; Personalización del instalador NSIS de Nexusjutsu (electron-builder: nsis.include).
; Todo el texto visible está en español. Si cambias este archivo, guárdalo en UTF-8 con BOM.

!include LogicLib.nsh
!include x64.nsh
!include nsDialogs.nsh

; Carpeta de datos elegida (se guarda en HKCU\Software\Nexusjutsu\DataDir; la app la lee en el primer arranque).
; La carpeta lleva el marcador .nexusjutsu-data (lo crean el instalador y la app): el desinstalador solo borra datos de una
; carpeta marcada, y solo se acepta una carpeta vacía, ya marcada o la de la instalación anterior.
!define NX_MARCADOR ".nexusjutsu-data"
Var NxDataDir
!ifndef BUILD_UNINSTALLER
  Var NxDataText
!endif

; Página extra tras elegir la carpeta de instalación: carpeta de datos y modelos.
!macro customPageAfterChangeDir
  !ifndef BUILD_UNINSTALLER
    Page custom NxDataPageCreate NxDataPageLeave

    Function NxDataBrowse
      nsDialogs::SelectFolderDialog "Elige la carpeta de datos de Nexusjutsu" "$NxDataDir"
      Pop $0
      ${If} $0 != error
        ${NSD_SetText} $NxDataText "$0"
      ${EndIf}
    FunctionEnd

    Function NxDataPageCreate
      !insertmacro MUI_HEADER_TEXT "Carpeta de datos y modelos" "Elige dónde se guardarán tus generaciones, personajes y modelos de IA."
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}
      ${NSD_CreateLabel} 0 0 100% 40u "Nexusjutsu guarda aquí tus imágenes, vídeos y personajes, y los modelos de IA que descargues, que pueden ocupar decenas de GB. Elige una unidad con mucho espacio libre. Puedes cambiarla más tarde en Configuración."
      Pop $0
      ${NSD_CreateText} 0 48u 78% 13u "$NxDataDir"
      Pop $NxDataText
      ${NSD_CreateButton} 80% 47u 20% 15u "Examinar…"
      Pop $0
      ${NSD_OnClick} $0 NxDataBrowse
      nsDialogs::Show
    FunctionEnd

    ; $R0 = "1" si $NxDataDir no existe, está vacía o ya es una carpeta de datos de Nexusjutsu; "0" si tiene otras cosas.
    Function NxCarpetaAdmisible
      Push $R1
      Push $R2
      Push $R3
      StrCpy $R0 "1"
      StrCpy $R3 "0"
      ClearErrors
      FindFirst $R1 $R2 "$NxDataDir\*.*"
      ${IfNot} ${Errors}
        ${DoWhile} $R2 != ""
          ${If} $R2 == "${NX_MARCADOR}"
            StrCpy $R3 "1"
          ${ElseIf} $R2 != "."
          ${AndIf} $R2 != ".."
            StrCpy $R0 "0"
          ${EndIf}
          FindNext $R1 $R2
        ${Loop}
        FindClose $R1
      ${EndIf}
      ${If} $R3 == "1"
        StrCpy $R0 "1"
      ${EndIf}
      Pop $R3
      Pop $R2
      Pop $R1
    FunctionEnd

    Function NxDataPageLeave
      ${NSD_GetText} $NxDataText $NxDataDir
      StrLen $0 $NxDataDir
      StrCpy $1 $NxDataDir 1 1
      StrCpy $2 $NxDataDir 2
      ${If} $0 <= 3
        MessageBox MB_OK|MB_ICONEXCLAMATION "Elige una carpeta concreta para los datos, no la raíz de una unidad (por ejemplo, D:\Nexusjutsu)."
        Abort
      ${ElseIf} $1 != ":"
      ${AndIf} $2 != "\\"
        MessageBox MB_OK|MB_ICONEXCLAMATION "Escribe una ruta completa, por ejemplo D:\Nexusjutsu\datos."
        Abort
      ${EndIf}
      ; La carpeta de una instalación anterior se acepta aunque aún no tenga el marcador (versiones antiguas).
      ReadRegStr $3 HKCU "Software\Nexusjutsu" "DataDir"
      ${If} $3 != $NxDataDir
        Push $R0
        Call NxCarpetaAdmisible
        StrCpy $4 $R0
        Pop $R0
        ${If} $4 != "1"
          MessageBox MB_OK|MB_ICONEXCLAMATION "Esa carpeta ya contiene otros archivos. Elige una carpeta vacía o nueva (por ejemplo, D:\Nexusjutsu\datos) para que tus datos no se mezclen con los de otros programas."
          Abort
        ${EndIf}
      ${EndIf}
    FunctionEnd
  !endif
!macroend

; Requisitos: Windows de 64 bits, Windows 10 22H2 (compilación 19045) o Windows 11. Se ejecuta en .onInit.
!macro customInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Nexusjutsu necesita Windows de 64 bits." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
  ${If} $0 != ""
  ${AndIf} $0 < 19045
    MessageBox MB_OK|MB_ICONSTOP "Nexusjutsu necesita Windows 10 versión 22H2 o Windows 11 (64 bits). Actualiza Windows y vuelve a ejecutar el instalador." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}

  ; Carpeta de datos propuesta: la de una instalación anterior o la predeterminada.
  ReadRegStr $NxDataDir HKCU "Software\Nexusjutsu" "DataDir"
  ${If} $NxDataDir == ""
    StrCpy $NxDataDir "$LOCALAPPDATA\Nexusjutsu\datos"
  ${EndIf}
!macroend

!macro customInstall
  CreateDirectory "$NxDataDir"
  WriteRegStr HKCU "Software\Nexusjutsu" "DataDir" "$NxDataDir"
  ${IfNot} ${FileExists} "$NxDataDir\${NX_MARCADOR}"
    ; Permisos solo para el usuario actual, SYSTEM y Administradores (SID, válidos en cualquier idioma), sin herencia:
    ; en otra unidad la ACL heredada suele dejar modificar la carpeta a cualquier usuario del equipo. Si icacls falla,
    ; se avisa en el registro de la instalación y se sigue.
    ReadEnvStr $R0 USERNAME
    ReadEnvStr $R1 USERDOMAIN
    ${If} $R1 != ""
      StrCpy $R0 "$R1\$R0"
    ${EndIf}
    nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$NxDataDir" /grant:r "$R0:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" /Q'
    Pop $R2
    ${If} $R2 == 0
      nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$NxDataDir" /inheritance:r /Q'
      Pop $R2
    ${EndIf}
    ${If} $R2 == 0
      nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$NxDataDir" /remove:g "*S-1-1-0" "*S-1-5-11" "*S-1-5-32-545" /Q'
      Pop $R2
    ${EndIf}
    ${If} $R2 != 0
      DetailPrint "Aviso: no se pudieron ajustar los permisos de la carpeta de datos (icacls: $R2). Nexusjutsu funcionará igualmente."
    ${EndIf}
    ClearErrors
    FileOpen $R3 "$NxDataDir\${NX_MARCADOR}" w
    ${IfNot} ${Errors}
      FileWrite $R3 "Carpeta de datos de Nexusjutsu. No borres este archivo: el desinstalador lo usa para reconocerla.$\r$\n"
      FileClose $R3
    ${Else}
      DetailPrint "Aviso: no se pudo crear el marcador de la carpeta de datos."
    ${EndIf}
  ${EndIf}
!macroend

; Al desinstalar pregunta si borrar también los datos. Por defecto NO; en silencio y en actualizaciones nunca se borran.
!macro customUnInstall
  ${IfNot} ${isUpdated}
  ${AndIfNot} ${Silent}
    ReadRegStr $NxDataDir HKCU "Software\Nexusjutsu" "DataDir"
    ${If} $NxDataDir == ""
      StrCpy $NxDataDir "$LOCALAPPDATA\Nexusjutsu\datos"
    ${EndIf}
    ; Salvaguarda 1: sin el marcador no es (con seguridad) una carpeta de Nexusjutsu y no se toca nada.
    ${IfNot} ${FileExists} "$NxDataDir\${NX_MARCADOR}"
      MessageBox MB_OK|MB_ICONINFORMATION "Tus datos se conservan en $NxDataDir.$\r$\n$\r$\nEsa carpeta no lleva la marca de Nexusjutsu, así que no se borra automáticamente. Si ya no la necesitas, bórrala a mano." /SD IDOK
      Goto nx_conservar
    ${EndIf}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "¿Quieres borrar también tus datos (generaciones, personajes y modelos)?$\r$\n$\r$\nCarpeta: $NxDataDir$\r$\n$\r$\nSi eliges «No», se conservarán y podrás reutilizarlos si vuelves a instalar Nexusjutsu." IDNO nx_conservar
    ; Salvaguarda 2: solo se borran las subcarpetas que crea Nexusjutsu, nunca el resto del contenido
    ; de la carpeta elegida.
    RMDir /r "$NxDataDir\db"
    RMDir /r "$NxDataDir\library"
    RMDir /r "$NxDataDir\characters"
    RMDir /r "$NxDataDir\models"
    RMDir /r "$NxDataDir\engine"
    RMDir /r "$NxDataDir\logs"
    Delete "$NxDataDir\${NX_MARCADOR}"
    RMDir "$NxDataDir"
    RMDir /r "$APPDATA\Nexusjutsu"
    DeleteRegKey HKCU "Software\Nexusjutsu"
    nx_conservar:
  ${EndIf}
!macroend
