; DevX Desktop NSIS installer hooks

!macro NSIS_HOOK_POSTINSTALL
  ; Register AppUserModelId in HKCU so Windows Toast notifications work even if the Start Menu shortcut is removed or moved.
  WriteRegStr HKCU "Software\Classes\AppUserModelId\dev.apvcode.devx.desktop" "DisplayName" "DevX Desktop"
  WriteRegStr HKCU "Software\Classes\AppUserModelId\dev.apvcode.devx.desktop" "IconUri" "$INSTDIR\devx-desktop.exe"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\dev.apvcode.devx.desktop"
!macroend
