#!/usr/bin/env bash
# Instala o LanguageTool (corretor pt-BR) como serviço local da VM do SuporteTI.
# - Escuta só em 127.0.0.1 (não fica exposto na rede); o texto revisado não sai do servidor.
# - Grava LANGUAGETOOL_URL em shared/.env e reinicia a API pelo start_prod.sh.
# - Exige memória suficiente: o LanguageTool com o modelo pt-BR usa ~600 MB de RAM;
#   numa VM sem folga ele cai no swap, demora minutos para responder e pesa na produção.
# Uso (na VM):  sudo bash install_languagetool.sh
#   FORCE=1 ignora a checagem de memória; LT_MEM=512m ajusta o limite da JVM.
set -euo pipefail

LT_DIR="${LT_DIR:-/opt/languagetool}"
LT_PORT="${LT_PORT:-8081}"
LT_MEM="${LT_MEM:-640m}"
MIN_TOTAL_MB="${MIN_TOTAL_MB:-3500}"
BASE_DIR="${BASE_DIR:-/home/whs/suporte-ti}"
APP_USER="${APP_USER:-whs}"
ENV_FILE="${ENV_FILE:-/home/whs/suporte-ti/shared/.env}"
LT_ZIP_URL="${LT_ZIP_URL:-https://languagetool.org/download/LanguageTool-stable.zip}"

if [ "$(id -u)" -ne 0 ]; then echo "Rode com sudo: sudo bash $0" >&2; exit 1; fi

total_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
avail_mb=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
echo ">> Memória: total ${total_mb} MB, disponível ${avail_mb} MB (o LanguageTool usa até ${LT_MEM})"
if [ "${total_mb:-0}" -lt "$MIN_TOTAL_MB" ] && [ "${FORCE:-0}" != "1" ]; then
  echo "ERRO: a VM tem ${total_mb} MB de RAM; recomendado ${MIN_TOTAL_MB} MB ou mais para rodar a API, o PostgreSQL e o LanguageTool juntos." >&2
  echo "      Aumente a memória da VM (Proxmox) e rode de novo, ou use FORCE=1 por sua conta e risco." >&2
  exit 1
fi

echo ">> Dependências (Java 17, unzip, curl)"
if ! command -v java >/dev/null 2>&1 || ! command -v unzip >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  apt-get update -q
  apt-get install -y -q openjdk-17-jre-headless unzip curl
fi

id languagetool >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin languagetool

echo ">> Baixando LanguageTool"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fSL --retry 3 -o "$tmp/lt.zip" "$LT_ZIP_URL"
unzip -q "$tmp/lt.zip" -d "$tmp"
src=$(find "$tmp" -maxdepth 1 -type d -name 'LanguageTool-*' | head -1)
[ -n "$src" ] || { echo "Pacote do LanguageTool inválido." >&2; exit 1; }
rm -rf "$LT_DIR.old"; [ -d "$LT_DIR" ] && mv "$LT_DIR" "$LT_DIR.old"
mv "$src" "$LT_DIR"
chown -R root:root "$LT_DIR"; chmod -R a+rX "$LT_DIR"

echo ">> Serviço systemd languagetool.service (127.0.0.1:${LT_PORT})"
cat > /etc/systemd/system/languagetool.service <<UNIT
[Unit]
Description=LanguageTool (corretor pt-BR do SuporteTI)
After=network.target

[Service]
User=languagetool
Group=languagetool
WorkingDirectory=${LT_DIR}
ExecStart=/usr/bin/java -Xms128m -Xmx${LT_MEM} -cp ${LT_DIR}/languagetool-server.jar org.languagetool.server.HTTPServer --port ${LT_PORT}
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now languagetool
systemctl restart languagetool

echo ">> Aguardando o corretor responder (a 1ª revisão carrega o dicionário pt-BR; pode levar até 3 min)"
ok=0
for _ in $(seq 1 18); do
  if curl -fsS --max-time 10 "http://127.0.0.1:${LT_PORT}/v2/check" --data-urlencode "language=pt-BR" --data-urlencode "text=Eu nao consigo imprimi." -o "$tmp/out.json" 2>/dev/null; then ok=1; break; fi
  sleep 2
done
if [ "$ok" -ne 1 ]; then
  echo "ERRO: LanguageTool não respondeu. Desligando o serviço para não pesar na produção." >&2
  echo "      Veja: journalctl -u languagetool -n 50 ; free -m" >&2
  systemctl disable --now languagetool || true
  exit 1
fi
echo "   Teste: $(grep -o '"matches":\[[^]]*' "$tmp/out.json" | grep -o '"message"' | wc -l) erro(s) encontrados em 'Eu nao consigo imprimi.'"

echo ">> Configurando a API (${ENV_FILE})"
if [ -f "$ENV_FILE" ]; then
  if grep -q '^LANGUAGETOOL_URL=' "$ENV_FILE"; then
    sed -i "s#^LANGUAGETOOL_URL=.*#LANGUAGETOOL_URL='http://127.0.0.1:${LT_PORT}'#" "$ENV_FILE"
  else
    printf "\nLANGUAGETOOL_URL='http://127.0.0.1:%s'\n" "$LT_PORT" >> "$ENV_FILE"
  fi
else
  echo "AVISO: $ENV_FILE não encontrado; defina LANGUAGETOOL_URL='http://127.0.0.1:${LT_PORT}' manualmente." >&2
fi
# A API de produção é iniciada pelo start_prod.sh (não por systemd); ele relê o shared/.env.
if [ -x "$BASE_DIR/shared/start_prod.sh" ]; then
  sudo -u "$APP_USER" -H bash "$BASE_DIR/shared/start_prod.sh" "$BASE_DIR" >/dev/null
  echo "   API reiniciada."
else
  echo "AVISO: $BASE_DIR/shared/start_prod.sh não encontrado; reinicie a API manualmente." >&2
fi

rm -rf "$LT_DIR.old"
echo "LANGUAGETOOL_OK"
