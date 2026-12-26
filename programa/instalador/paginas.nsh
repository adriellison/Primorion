; The pages of the installer of the Primorion, with the same face of the box that installs the items: the picture at the
; left, in every page, and one thing at a time at the right. They only choose the folder and the shortcut and show the
; progress: what is installed, and how, is in the section of the model.
!include nsDialogs.nsh
!include WinMessages.nsh
!define LADO 236
!define LARGURA 760
!define ALTURA 500
!define TINTA 0x111827
!define APAGADO 0x5B6475
!define PAPEL 0xFFFFFF
Var Dpi
Var Lado
Var LadoImagem
Var FonteTitulo
Var FonteTexto
Var FonteForte
Var VersaoDaqui
Var Atalho
Var CampoPasta
Var CampoAtalho
Var CampoAbrir

; Measures in pixels of a screen at 100%, turned into the ones of this screen.
!macro PX VALOR SAI
  IntOp ${SAI} ${VALOR} * $Dpi
  IntOp ${SAI} ${SAI} / 96
!macroend
!macro POR JANELA X Y L A
  !insertmacro PX ${X} $R1
  !insertmacro PX ${Y} $R2
  !insertmacro PX ${L} $R3
  !insertmacro PX ${A} $R4
  System::Call 'user32::SetWindowPos(p ${JANELA}, p 0, i R1, i R2, i R3, i R4, i 0x14)'
!macroend

!macro ESCONDER ID
  GetDlgItem $0 $HWNDPARENT ${ID}
  ShowWindow $0 ${SW_HIDE}
!macroend

Function Lado
  ; $R0: abrir, copiar or pronto. The picture drawn for the nearest size is taken, so that the text in it stays sharp.
  StrCpy $R5 100
  ${If} $Dpi >= 168
    StrCpy $R5 200
  ${ElseIf} $Dpi >= 132
    StrCpy $R5 150
  ${ElseIf} $Dpi >= 108
    StrCpy $R5 125
  ${EndIf}
  !insertmacro PX ${LADO} $R1
  !insertmacro PX ${ALTURA} $R2
  System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\$R0-$R5.bmp", i 0, i R1, i R2, i 0x10) p .R6'
  SendMessage $Lado ${STM_SETIMAGE} 0 $R6
  ${If} $LadoImagem P<> 0
    System::Call 'gdi32::DeleteObject(p $LadoImagem)'
  ${EndIf}
  StrCpy $LadoImagem $R6
FunctionEnd

; Once, when the window is created: its size, the white behind, the picture and the place of the buttons.
Function JanelaPronta
  InitPluginsDir
  File "/oname=$PLUGINSDIR\abrir-100.bmp" "${AQUI}/imagens/abrir-100.bmp"
  File "/oname=$PLUGINSDIR\abrir-125.bmp" "${AQUI}/imagens/abrir-125.bmp"
  File "/oname=$PLUGINSDIR\abrir-150.bmp" "${AQUI}/imagens/abrir-150.bmp"
  File "/oname=$PLUGINSDIR\abrir-200.bmp" "${AQUI}/imagens/abrir-200.bmp"
  File "/oname=$PLUGINSDIR\copiar-100.bmp" "${AQUI}/imagens/copiar-100.bmp"
  File "/oname=$PLUGINSDIR\copiar-125.bmp" "${AQUI}/imagens/copiar-125.bmp"
  File "/oname=$PLUGINSDIR\copiar-150.bmp" "${AQUI}/imagens/copiar-150.bmp"
  File "/oname=$PLUGINSDIR\copiar-200.bmp" "${AQUI}/imagens/copiar-200.bmp"
  File "/oname=$PLUGINSDIR\pronto-100.bmp" "${AQUI}/imagens/pronto-100.bmp"
  File "/oname=$PLUGINSDIR\pronto-125.bmp" "${AQUI}/imagens/pronto-125.bmp"
  File "/oname=$PLUGINSDIR\pronto-150.bmp" "${AQUI}/imagens/pronto-150.bmp"
  File "/oname=$PLUGINSDIR\pronto-200.bmp" "${AQUI}/imagens/pronto-200.bmp"
  ; Windows before the 1607 has no answer for one window, so the one of the screen is used.
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .s'
  Pop $Dpi
  ${If} $Dpi == "error"
  ${OrIf} $Dpi < 96
    System::Call 'user32::GetDC(p 0) p .R1'
    System::Call 'gdi32::GetDeviceCaps(p R1, i 88) i .R2'
    System::Call 'user32::ReleaseDC(p 0, p R1)'
    StrCpy $Dpi $R2
  ${EndIf}
  ${If} $Dpi < 96
    StrCpy $Dpi 96
  ${EndIf}
  !insertmacro PX 21 $R1
  !insertmacro PX 14 $R2
  System::Call 'gdi32::CreateFont(i -$R1, i 0, i 0, i 0, i 600, i 0, i 0, i 0, i 1, i 0, i 0, i 5, i 0, t "Segoe UI Semibold") p .s'
  Pop $FonteTitulo
  System::Call 'gdi32::CreateFont(i -$R2, i 0, i 0, i 0, i 400, i 0, i 0, i 0, i 1, i 0, i 0, i 5, i 0, t "Segoe UI") p .s'
  Pop $FonteTexto
  System::Call 'gdi32::CreateFont(i -$R2, i 0, i 0, i 0, i 600, i 0, i 0, i 0, i 1, i 0, i 0, i 5, i 0, t "Segoe UI Semibold") p .s'
  Pop $FonteForte

  ; What the frame of NSIS has and this one does not: header, lines and the note of who made the tool.
  !insertmacro ESCONDER 1034
  !insertmacro ESCONDER 1035
  !insertmacro ESCONDER 1036
  !insertmacro ESCONDER 1037
  !insertmacro ESCONDER 1038
  !insertmacro ESCONDER 1039
  !insertmacro ESCONDER 1045
  !insertmacro ESCONDER 1256
  !insertmacro ESCONDER 1028
  !insertmacro ESCONDER 1046
  SetCtlColors $HWNDPARENT ${TINTA} ${PAPEL}

  ; The size of the inside, plus the frame of this Windows, in the middle of the screen.
  !insertmacro PX ${LARGURA} $R1
  !insertmacro PX ${ALTURA} $R2
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, @ r9)'
  System::Call '*$9(i .R3, i .R4, i .R5, i .R6)'
  System::Call 'user32::GetClientRect(p $HWNDPARENT, @ r9)'
  System::Call '*$9(i, i, i .R7, i .R8)'
  IntOp $R5 $R5 - $R3
  IntOp $R5 $R5 - $R7
  IntOp $R6 $R6 - $R4
  IntOp $R6 $R6 - $R8
  IntOp $R1 $R1 + $R5
  IntOp $R2 $R2 + $R6
  System::Call 'user32::GetSystemMetrics(i 0) i .R3'
  System::Call 'user32::GetSystemMetrics(i 1) i .R4'
  IntOp $R3 $R3 - $R1
  IntOp $R3 $R3 / 2
  IntOp $R4 $R4 - $R2
  IntOp $R4 $R4 / 2
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i R3, i R4, i R1, i R2, i 0x14)'

  !insertmacro PX ${LADO} $R1
  !insertmacro PX ${ALTURA} $R2
  System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x5000000E, i 0, i 0, i R1, i R2, p $HWNDPARENT, p 0, p 0, p 0) p .s'
  Pop $Lado
  StrCpy $LadoImagem 0
  StrCpy $R0 "abrir"
  Call Lado

  GetDlgItem $0 $HWNDPARENT 1018
  !insertmacro POR $0 268 34 460 384
  ; NSIS shows the button of going back again in each page. Out of the window, it does not matter.
  GetDlgItem $0 $HWNDPARENT 3
  !insertmacro POR $0 -900 -900 10 10
  GetDlgItem $0 $HWNDPARENT 1
  !insertmacro POR $0 606 442 122 34
  SendMessage $0 ${WM_SETFONT} $FonteForte 1
  GetDlgItem $0 $HWNDPARENT 2
  !insertmacro POR $0 500 442 96 34
  SendMessage $0 ${WM_SETFONT} $FonteTexto 1
FunctionEnd

!macro TEXTO X Y L A FONTE COR PALAVRAS
  !insertmacro PX ${X} $R1
  !insertmacro PX ${Y} $R2
  !insertmacro PX ${L} $R3
  !insertmacro PX ${A} $R4
  nsDialogs::CreateControl "STATIC" ${DEFAULT_STYLES}|${SS_NOPREFIX} 0 $R1 $R2 $R3 $R4 "${PALAVRAS}"
  Pop $0
  SendMessage $0 ${WM_SETFONT} ${FONTE} 1
  SetCtlColors $0 ${COR} ${PAPEL}
!macroend
!macro CAIXINHA Y PALAVRAS SAI
  !insertmacro PX ${Y} $R2
  !insertmacro PX 460 $R3
  !insertmacro PX 24 $R4
  nsDialogs::CreateControl "BUTTON" ${DEFAULT_STYLES}|${WS_TABSTOP}|${BS_AUTOCHECKBOX} 0 0 $R2 $R3 $R4 "${PALAVRAS}"
  Pop ${SAI}
  SendMessage ${SAI} ${WM_SETFONT} $FonteTexto 1
  SetCtlColors ${SAI} ${TINTA} ${PAPEL}
!macroend
!macro BOTAO ID PALAVRAS
  GetDlgItem $0 $HWNDPARENT ${ID}
  SendMessage $0 ${WM_SETTEXT} 0 "STR:${PALAVRAS}"
!macroend

; --- First page: what it is, where it goes and one button ---
Page custom Inicio InicioSai
Function Inicio
  ${IfThen} $PassiveMode = 1 ${|} Abort ${|}
  StrCpy $R0 "abrir"
  Call Lado
  ReadRegStr $VersaoDaqui SHCTX "${UNINSTKEY}" "DisplayVersion"
  nsDialogs::Create 1018
  Pop $0
  SetCtlColors $0 ${TINTA} ${PAPEL}
  ${If} $VersaoDaqui == ""
    !insertmacro TEXTO 0 0 460 32 $FonteTitulo ${TINTA} "Instalar o Primorion"
    !insertmacro BOTAO 1 "Instalar"
  ${ElseIf} $VersaoDaqui == "${VERSION}"
    !insertmacro TEXTO 0 0 460 32 $FonteTitulo ${TINTA} "Instalar de novo"
    !insertmacro BOTAO 1 "Instalar"
  ${Else}
    !insertmacro TEXTO 0 0 460 32 $FonteTitulo ${TINTA} "Atualizar o Primorion"
    !insertmacro BOTAO 1 "Atualizar"
  ${EndIf}
  ${If} $VersaoDaqui == ""
    !insertmacro TEXTO 0 36 460 22 $FonteTexto ${APAGADO} "Versão ${VERSION}, grátis e de código aberto."
    !insertmacro TEXTO 0 76 460 64 $FonteTexto ${TINTA} "Suas IAs planejam, programam, testam e revisam. Você acompanha e aprova. Ele usa as IAs que você já tem."
  ${ElseIf} $VersaoDaqui == "${VERSION}"
    !insertmacro TEXTO 0 36 460 22 $FonteTexto ${APAGADO} "A versão ${VERSION} já está neste computador."
    !insertmacro TEXTO 0 76 460 64 $FonteTexto ${TINTA} "Instalar de novo conserta arquivos do programa. Seus projetos e configurações continuam como estão."
  ${Else}
    !insertmacro TEXTO 0 36 460 22 $FonteTexto ${APAGADO} "Da $VersaoDaqui para a ${VERSION}."
    !insertmacro TEXTO 0 76 460 64 $FonteTexto ${TINTA} "Seus projetos e configurações continuam como estão. Se o Primorion estiver aberto, ele fecha durante a instalação."
  ${EndIf}
  !insertmacro TEXTO 0 164 460 22 $FonteForte ${TINTA} "Pasta do programa"
  !insertmacro PX 190 $R2
  !insertmacro PX 356 $R3
  !insertmacro PX 28 $R4
  nsDialogs::CreateControl "EDIT" ${DEFAULT_STYLES}|${WS_TABSTOP}|${ES_AUTOHSCROLL} ${WS_EX_CLIENTEDGE} 0 $R2 $R3 $R4 "$INSTDIR"
  Pop $CampoPasta
  SendMessage $CampoPasta ${WM_SETFONT} $FonteTexto 1
  !insertmacro PX 366 $R1
  !insertmacro PX 94 $R3
  nsDialogs::CreateControl "BUTTON" ${DEFAULT_STYLES}|${WS_TABSTOP} 0 $R1 $R2 $R3 $R4 "Mudar..."
  Pop $1
  SendMessage $1 ${WM_SETFONT} $FonteTexto 1
  ${NSD_OnClick} $1 InicioPasta
  ${If} $VersaoDaqui != ""
    ; The program that is already here is the one replaced, so its folder is not a choice.
    EnableWindow $CampoPasta 0
    EnableWindow $1 0
  ${EndIf}
  !insertmacro CAIXINHA 240 "Criar um atalho na área de trabalho" $CampoAtalho
  ; In an update, who took the shortcut away does not get it back.
  ${If} $VersaoDaqui != ""
  ${AndIfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
    StrCpy $Atalho 0
  ${EndIf}
  ${If} $Atalho != 0
    SendMessage $CampoAtalho ${BM_SETCHECK} 1 0
  ${EndIf}
  !insertmacro TEXTO 0 340 460 40 $FonteTexto ${APAGADO} "Para tirar o programa depois, use Aplicativos, nas configurações do Windows."
  !insertmacro BOTAO 2 "Cancelar"
  GetDlgItem $0 $HWNDPARENT 1
  ${NSD_SetFocus} $0
  nsDialogs::Show
FunctionEnd
Function InicioPasta
  Pop $0
  ${NSD_GetText} $CampoPasta $1
  nsDialogs::SelectFolderDialog "Escolha onde instalar o Primorion" $1
  Pop $1
  ${If} $1 != error
    ; Its own folder, so that nothing else is in the way when the program is replaced or removed.
    ${GetFileName} $1 $2
    ${If} $2 != "${PRODUCTNAME}"
      StrCpy $1 "$1\${PRODUCTNAME}"
    ${EndIf}
    ${NSD_SetText} $CampoPasta $1
  ${EndIf}
FunctionEnd
Function InicioSai
  SendMessage $CampoAtalho ${BM_GETCHECK} 0 0 $Atalho
  ${If} $VersaoDaqui == ""
    ${NSD_GetText} $CampoPasta $1
    StrCpy $2 $1 2 1
    ${If} $2 != ":\"
      MessageBox MB_ICONEXCLAMATION "Escolha uma pasta deste computador, como C:\Programas\Primorion."
      Abort
    ${EndIf}
    StrCpy $INSTDIR $1
  ${EndIf}
FunctionEnd

; --- The progress ---
Function Copiando
  StrCpy $R0 "copiar"
  Call Lado
  GetDlgItem $0 $HWNDPARENT 1
  ShowWindow $0 ${SW_HIDE}
  FindWindow $1 "#32770" "" $HWNDPARENT
  SetCtlColors $1 ${TINTA} ${PAPEL}
  !insertmacro PX 32 $R2
  !insertmacro PX 460 $R3
  System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "Instalando o Primorion", i 0x50000080, i 0, i 0, i R3, i R2, p r1, p 0, p 0, p 0) p .r0'
  SendMessage $0 ${WM_SETFONT} $FonteTitulo 1
  SetCtlColors $0 ${TINTA} ${PAPEL}
  GetDlgItem $0 $1 1006
  !insertmacro POR $0 0 42 460 40
  SendMessage $0 ${WM_SETFONT} $FonteTexto 1
  SetCtlColors $0 ${APAGADO} ${PAPEL}
  GetDlgItem $0 $1 1004
  !insertmacro POR $0 0 92 460 12
  GetDlgItem $0 $1 1027
  !insertmacro POR $0 0 122 130 30
  SendMessage $0 ${WM_SETFONT} $FonteTexto 1
  GetDlgItem $0 $1 1016
  !insertmacro POR $0 0 122 460 258
FunctionEnd

; --- The last page ---
Function Fim
  ${IfThen} $PassiveMode = 1 ${|} Abort ${|}
  ${If} $Atalho = 1
    Call CreateOrUpdateDesktopShortcut
  ${EndIf}
  StrCpy $R0 "pronto"
  Call Lado
  nsDialogs::Create 1018
  Pop $0
  SetCtlColors $0 ${TINTA} ${PAPEL}
  !insertmacro TEXTO 0 0 460 32 $FonteTitulo ${TINTA} "Tudo pronto"
  !insertmacro TEXTO 0 36 460 22 $FonteTexto ${APAGADO} "O Primorion ${VERSION} está instalado."
  ${If} $VersaoDaqui == ""
    !insertmacro TEXTO 0 76 460 64 $FonteTexto ${TINTA} "Na primeira abertura, ele ajuda a ligar as suas IAs e a escolher o primeiro projeto. Dá para pular e só olhar."
  ${Else}
    !insertmacro TEXTO 0 76 460 64 $FonteTexto ${TINTA} "O que mudou nesta versão está em Novidades, no rodapé do menu."
  ${EndIf}
  !insertmacro CAIXINHA 160 "Abrir o Primorion agora" $CampoAbrir
  SendMessage $CampoAbrir ${BM_SETCHECK} 1 0
  !insertmacro BOTAO 1 "Concluir"
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1
  EnableWindow $0 1
  ShowWindow $0 ${SW_SHOW}
  ${NSD_SetFocus} $0
  nsDialogs::Show
FunctionEnd
Function FimSai
  SendMessage $CampoAbrir ${BM_GETCHECK} 0 0 $0
  ${If} $0 = 1
    Call RunMainBinary
  ${EndIf}
FunctionEnd
