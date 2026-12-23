#!/usr/bin/env bash
# Baixa as fontes abertas do ACBr na revisão conferida. Uso: fiscal/fontes.sh <pasta>
set -euo pipefail
REV=49969; BASE=https://svn.code.sf.net/p/acbr/code/trunk2; OUT=$1
mkdir -p "$OUT"
for s in Fontes Pacotes Projetos/ACBrLib/Fontes DLLs/LibXml2/x64 Exemplos/ACBrDFe/Schemas/NFe Exemplos/ACBrDFe/Schemas/NFSe/PadraoNacional; do
  mkdir -p "$OUT/$(dirname "$s")"
  for t in 1 2 3 4 5; do svn export --force --non-interactive -q -r $REV "$BASE/$s" "$OUT/$s" && ok=1 && break; ok=0; sleep $((t * 5)); done
  [ "$ok" = 1 ] || { echo "Não baixou: $s"; exit 1; }
done
# Componentes de impressão usados pelos pacotes do ACBr, em commit fixo.
get() { git init -q "$OUT/_externo/$1"; git -C "$OUT/_externo/$1" fetch -q --depth 1 "$2" "$3"; git -C "$OUT/_externo/$1" checkout -q FETCH_HEAD; rm -rf "$OUT/_externo/$1/.git"; }
get fortes https://github.com/fortesinformatica/fortesreport-ce.git 888e387faca5a691b246a6b493776b8435be59f3
get powerpdf https://github.com/drungrin/PowerPDF.git 213b144a123811e96dd8baebb592d9e72be958ca
echo $REV > "$OUT/revisao.txt"
