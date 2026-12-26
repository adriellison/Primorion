; Where these files are, for the pages (paginas.nsh) and their pictures.
!define AQUI "${__FILEDIR__}"
; The hooks run before the installer closes an open Primorion, so they close it first. The server then ends by itself,
; undoing the step in progress, and only after that its files are free. Without this wait, an update over an open
; Primorion would stop in the middle.
!macro ESPERAR_SERVIDOR
  !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  StrCpy $R9 0
  ${Do}
    ClearErrors
    Delete "$INSTDIR\recursos\node.exe"
    ${IfNot} ${Errors}
      ${ExitDo}
    ${EndIf}
    IntOp $R9 $R9 + 1
    Sleep 500
  ${LoopUntil} $R9 > 120
  ${If} $R9 > 120
    Abort "O Primorion ainda está encerrando. Espere um pouco e tente de novo. Nada foi alterado."
  ${EndIf}
!macroend
; Up to 0.29 the program was called AGENT-HARNESS. The new name goes in the same folder, over it, so that the
; computer keeps one program and the update that opened this installer finds the program where it was.
!define ANTIGO "AGENT-HARNESS"
!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R8 HKCU "${MANUKEY}\${ANTIGO}" ""
  ${If} $R8 != ""
  ${AndIf} ${FileExists} "$R8\${MAINBINARYNAME}.exe"
    StrCpy $R7 $INSTDIR
    StrCpy $INSTDIR $R8
    SetOutPath $INSTDIR
    ${If} $R7 != $INSTDIR
      RMDir "$R7"
    ${EndIf}
  ${EndIf}
  !insertmacro ESPERAR_SERVIDOR
  ; Files that the new version no longer has must not stay from the old one.
  RMDir /r "$INSTDIR\recursos\harness"
!macroend
; The window needs WebView2. The installer of Tauri skips it in an update, takes the empty version 0.0.0.0 as installed and
; does not look at the result, so on a clean Windows the program could open with nothing to draw with.
!define WEBVIEW2_CHAVE "Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!macro LER_WEBVIEW2
  StrCpy $R5 ""
  ReadRegStr $R5 HKLM "SOFTWARE\WOW6432Node\${WEBVIEW2_CHAVE}" "pv"
  ${If} $R5 == ""
  ${OrIf} $R5 == "0.0.0.0"
    ReadRegStr $R5 HKLM "SOFTWARE\${WEBVIEW2_CHAVE}" "pv"
  ${EndIf}
  ${If} $R5 == ""
  ${OrIf} $R5 == "0.0.0.0"
    ReadRegStr $R5 HKCU "SOFTWARE\${WEBVIEW2_CHAVE}" "pv"
  ${EndIf}
  ${If} $R5 == "0.0.0.0"
    StrCpy $R5 ""
  ${EndIf}
  ; Windows Sandbox has the note in the registry and not the program.
  ${If} $R5 != ""
  ${AndIfNot} ${FileExists} "$PROGRAMFILES32\Microsoft\EdgeWebView\Application\$R5\msedgewebview2.exe"
  ${AndIfNot} ${FileExists} "$LOCALAPPDATA\Microsoft\EdgeWebView\Application\$R5\msedgewebview2.exe"
    StrCpy $R5 ""
  ${EndIf}
!macroend
!macro GARANTIR_WEBVIEW2
  !insertmacro LER_WEBVIEW2
  ${If} $R5 == ""
    DetailPrint "Instalando o WebView2, da Microsoft..."
    Delete "$TEMP\PrimorionWebView2.exe"
    nsExec::Exec '"$SYSDIR\curl.exe" -sSL --retry 3 -o "$TEMP\PrimorionWebView2.exe" "https://go.microsoft.com/fwlink/p/?LinkId=2124703"'
    Pop $R6
    ${If} ${FileExists} "$TEMP\PrimorionWebView2.exe"
      ExecWait '"$TEMP\PrimorionWebView2.exe" /silent /install' $R6
      ; It may answer before the end.
      StrCpy $R9 0
      ${Do}
        !insertmacro LER_WEBVIEW2
        ${If} $R5 != ""
          ${ExitDo}
        ${EndIf}
        IntOp $R9 $R9 + 1
        Sleep 1000
      ${LoopUntil} $R9 > 90
      Delete "$TEMP\PrimorionWebView2.exe"
    ${EndIf}
  ${EndIf}
!macroend
; Each kind of file has its own picture. Tauri gives all of them the one of the program.
!macro ICONE TIPO
  WriteRegStr SHCTX "Software\Classes\Primorion.${TIPO}\DefaultIcon" "" "$INSTDIR\icones\${TIPO}.ico,0"
!macroend
!macro NSIS_HOOK_POSTINSTALL
  !insertmacro GARANTIR_WEBVIEW2
  !insertmacro ICONE tema
  !insertmacro ICONE agente
  !insertmacro ICONE skill
  !insertmacro ICONE fluxo
  ; Tells Windows to draw the files again.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ; There is nothing to read when it ends: the last page comes by itself.
  SetAutoClose true
  ReadRegStr $R8 HKCU "${MANUKEY}\${ANTIGO}" ""
  ${If} $R8 != ""
    ${If} ${FileExists} "$SMPROGRAMS\${ANTIGO}.lnk"
      Delete "$SMPROGRAMS\${ANTIGO}.lnk"
      CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${EndIf}
    ${If} ${FileExists} "$DESKTOP\${ANTIGO}.lnk"
      Delete "$DESKTOP\${ANTIGO}.lnk"
      CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
    ${EndIf}
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${ANTIGO}"
    DeleteRegKey HKCU "${MANUKEY}\${ANTIGO}"
  ${EndIf}
!macroend
!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro ESPERAR_SERVIDOR
!macroend
!macro NSIS_HOOK_POSTUNINSTALL
  ; Only when the person marks the box of the uninstaller, and never while a new version is being installed.
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    RMDir /r "$LOCALAPPDATA\AgentHarness"
  ${EndIf}
  RMDir /r "$INSTDIR\recursos"
  RMDir /r "$INSTDIR\icones"
  RMDir "$INSTDIR"
!macroend
