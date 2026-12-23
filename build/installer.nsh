; Atalho da loja fictícia no Menu Iniciar. Usa outro banco e outra porta: não toca nos dados reais.
!macro customInstall
  CreateShortCut "$SMPROGRAMS\MarketPDV Demonstração.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--demo"
!macroend
!macro customUnInstall
  Delete "$SMPROGRAMS\MarketPDV Demonstração.lnk"
!macroend
