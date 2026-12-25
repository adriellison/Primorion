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
!macro NSIS_HOOK_POSTINSTALL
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
  RMDir "$INSTDIR"
!macroend
