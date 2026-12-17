; Hooks for Tauri's NSIS installer (tauri.conf.json bundle.windows.nsis.installerHooks).
;
; The app was "Offdesk" up to 0.7.11, "Offdesk DEV"/"Offdesk Dev" from 0.7.12,
; "ODK" briefly, and is now "Offdesk" again. Tauri's installer keys an install
; on the product name (its Add/Remove Programs entry, install folder and
; shortcuts), so without this the new installer would put a second copy beside
; older "Offdesk Dev" or "ODK" installs. Before installing, silently remove any
; previous install under those old names (only when it is this app's binary);
; app data lives under dev.offdesk.desktop and is kept intact.

!macro OFFDESK_REMOVE_OLD_INSTALL OLD_NAME
  ReadRegStr $R8 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLD_NAME}" "MainBinaryName"
  ${If} $R8 == "${MAINBINARYNAME}.exe"
    ReadRegStr $R9 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLD_NAME}" "UninstallString"
    ReadRegStr $R7 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLD_NAME}" "InstallLocation"
    ; InstallLocation is written quoted; `_?=` takes the bare folder.
    StrCpy $R6 $R7 1
    ${If} $R6 == '"'
      StrCpy $R7 $R7 -1 1
    ${EndIf}
    ${If} $R9 != ""
    ${AndIf} $R7 != ""
      DetailPrint "Removing the previous install, ${OLD_NAME} (now Offdesk)"
      ExecWait '$R9 /S _?=$R7' $R6
      Delete "$R7\uninstall.exe"
      RMDir "$R7"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro OFFDESK_REMOVE_OLD_INSTALL "Offdesk Dev"
  !insertmacro OFFDESK_REMOVE_OLD_INSTALL "ODK"
!macroend
