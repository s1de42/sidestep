!macro NSIS_HOOK_PREINSTALL
  nsExec::ExecToLog 'taskkill /F /IM sidestep.exe /T'
  nsExec::ExecToLog 'taskkill /F /IM sing-box.exe /T'
!macroend
