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
; Desinstalador: "1" solo si el usuario confirmó dos veces el borrado de cada categoría (por defecto "0": no se borra nada).
!ifdef BUILD_UNINSTALLER
  Var NxBorroPersonales
  Var NxBorroModelos
!else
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

    ; H2: $R0 = "1" si $NxDataDir es la carpeta de instalación ($INSTDIR) o está dentro de ella; "0" si no. El desinstalador
    ; borra la carpeta de instalación y la reparación reinstala encima: los datos nunca deben vivir ahí. Las comparaciones de
    ; LogicLib (== y !=) no distinguen mayúsculas, igual que Windows. «D:\Nexusjutsu-datos» NO está dentro de «D:\Nexusjutsu».
    Function NxDentroDeInstalacion
      Push $R1
      Push $R2
      Push $R3
      Push $R4
      StrCpy $R0 "0"
      StrCpy $R1 "$INSTDIR"
      StrCpy $R2 $R1 1 -1
      ${If} $R2 == "\"
        StrCpy $R1 $R1 -1
      ${EndIf}
      StrLen $R2 $R1
      ${If} $R2 > 0
        StrCpy $R3 $NxDataDir $R2
        ${If} $R3 == $R1
          StrLen $R4 $NxDataDir
          ${If} $R4 == $R2
            StrCpy $R0 "1"
          ${Else}
            StrCpy $R3 $NxDataDir 1 $R2
            ${If} $R3 == "\"
              StrCpy $R0 "1"
            ${EndIf}
          ${EndIf}
        ${EndIf}
      ${EndIf}
      Pop $R4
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
      ; H2: los datos no pueden estar dentro de la carpeta de instalación (se borraría con la aplicación).
      Push $R0
      Call NxDentroDeInstalacion
      StrCpy $4 $R0
      Pop $R0
      ${If} $4 == "1"
        MessageBox MB_OK|MB_ICONEXCLAMATION "La carpeta de datos no puede estar dentro de la carpeta de instalación ($INSTDIR): se borraría al desinstalar o reparar Nexusjutsu.$\r$\n$\r$\nElige otra carpeta (por ejemplo, D:\Nexusjutsu-datos)."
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
  ; Defensa H2 también sin la página (instalación silenciosa o registro antiguo): nunca se crean datos dentro de $INSTDIR.
  Call NxDentroDeInstalacion
  ${If} $R0 == "1"
    DetailPrint "Aviso: la carpeta de datos estaba dentro de la carpeta de instalación; se usa $LOCALAPPDATA\Nexusjutsu\datos."
    StrCpy $NxDataDir "$LOCALAPPDATA\Nexusjutsu\datos"
  ${EndIf}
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

; ------------------------------------------------------------------------------------------------------------------
; DESINSTALACIÓN (H3). POR DEFECTO NO SE BORRA NADA DE LOS DATOS: modelos, LoRA, proyectos, personajes, configuración y base
; de datos se conservan. El borrado es opcional, va por categorías SEPARADAS y cada una exige dos confirmaciones explícitas
; (la segunda muestra las rutas), con «No» como botón por defecto en todas. La desinstalación silenciosa (/S) y la de
; actualización (isUpdated) no preguntan ni borran nada. Solo se borra dentro de una carpeta con el marcador de datos y sin
; seguir uniones (junctions) ni enlaces simbólicos. Nunca se tocan las carpetas de modelos de OTROS discos (ubicaciones).
; ------------------------------------------------------------------------------------------------------------------

; Borra una subcarpeta SIN seguir enlaces: si ella misma es una unión/enlace (atributo 0x400) solo se quita el enlace (RMDir sin
; /r no entra en el destino); si contiene enlaces o uniones en cualquier nivel (dir /AL), o no se pudo comprobar, NO se borra y
; se avisa. Solo entonces se usa RMDir /r (el ÚNICO de este archivo). Sin validación real: requiere Windows.
!macro NxBorrarSeguro RUTA ID
  ${If} ${FileExists} "${RUTA}\*.*"
    System::Call 'kernel32::GetFileAttributesW(w "${RUTA}") i .R8'
    IntOp $R8 $R8 & 0x400
    ${If} $R8 != 0
      RMDir "${RUTA}"
      Goto nx_listo_${ID}
    ${EndIf}
    nsExec::ExecToStack '"$SYSDIR\cmd.exe" /d /c dir /AL /S /B "${RUTA}"'
    Pop $R8
    Pop $R9
    ${If} $R8 != 1
      MessageBox MB_OK|MB_ICONEXCLAMATION "No se borró «${RUTA}» porque contiene enlaces o uniones a otras carpetas (o no se pudo comprobar). Por seguridad no se sigue ningún enlace. Revísala y, si quieres, bórrala a mano." /SD IDOK
      Goto nx_listo_${ID}
    ${EndIf}
    RMDir /r "${RUTA}"
  ${EndIf}
  nx_listo_${ID}:
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
  ${AndIfNot} ${Silent}
    ReadRegStr $NxDataDir HKCU "Software\Nexusjutsu" "DataDir"
    ${If} $NxDataDir == ""
      StrCpy $NxDataDir "$LOCALAPPDATA\Nexusjutsu\datos"
    ${EndIf}
    StrCpy $NxBorroPersonales "0"
    StrCpy $NxBorroModelos "0"
    ; Salvaguarda 0: si la propia carpeta de datos es una unión o un enlace (atributo 0x400) no se borra nada a través de ella.
    StrCpy $R8 "0"
    ${If} ${FileExists} "$NxDataDir\*.*"
      System::Call 'kernel32::GetFileAttributesW(w "$NxDataDir") i .R8'
      IntOp $R8 $R8 & 0x400
    ${EndIf}
    ${If} $R8 != 0
      MessageBox MB_OK|MB_ICONINFORMATION "Tus datos se conservan en $NxDataDir.$\r$\n$\r$\nEsa carpeta es un enlace o una unión a otra ubicación, así que no se borra automáticamente. Si ya no la necesitas, bórrala a mano." /SD IDOK
      Goto nx_conservar
    ${EndIf}
    ; Salvaguarda 1: sin el marcador no es (con seguridad) una carpeta de Nexusjutsu y no se toca nada.
    ${IfNot} ${FileExists} "$NxDataDir\${NX_MARCADOR}"
      MessageBox MB_OK|MB_ICONINFORMATION "Tus datos se conservan en $NxDataDir.$\r$\n$\r$\nEsa carpeta no lleva la marca de Nexusjutsu, así que no se borra automáticamente. Si ya no la necesitas, bórrala a mano." /SD IDOK
      Goto nx_conservar
    ${EndIf}
    MessageBox MB_OK|MB_ICONINFORMATION "Se desinstalará la aplicación. Tus datos NO se borran por defecto: modelos, LoRA, proyectos, personajes, configuración y base de datos se conservan en:$\r$\n$\r$\n$NxDataDir$\r$\n$\r$\nA continuación podrás elegir, por separado, si quieres borrar alguna categoría (dos confirmaciones cada una)." /SD IDOK

    ; ===== Categoría 1: datos personales y proyectos (db, library, characters, logs y configuración) =====
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "¿Quieres BORRAR tus datos personales y proyectos (personajes, generaciones, ajustes, base de datos y registros)?$\r$\n$\r$\nPor defecto la respuesta es «No»: se conservan y podrás reutilizarlos si vuelves a instalar Nexusjutsu." /SD IDNO IDNO nx_sin_personales
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "CONFIRMACIÓN FINAL. Se borrarán de forma PERMANENTE (sin papelera) estas carpetas:$\r$\n$\r$\n$NxDataDir\db$\r$\n$NxDataDir\library$\r$\n$NxDataDir\characters$\r$\n$NxDataDir\logs$\r$\n$APPDATA\Nexusjutsu$\r$\n$\r$\n¿Seguro que quieres borrar tus datos personales y proyectos? No se podrá deshacer." /SD IDNO IDNO nx_sin_personales
    !insertmacro NxBorrarSeguro "$NxDataDir\db" db
    !insertmacro NxBorrarSeguro "$NxDataDir\library" library
    !insertmacro NxBorrarSeguro "$NxDataDir\characters" characters
    !insertmacro NxBorrarSeguro "$NxDataDir\logs" logs
    !insertmacro NxBorrarSeguro "$APPDATA\Nexusjutsu" appdata
    StrCpy $NxBorroPersonales "1"
    nx_sin_personales:

    ; ===== Categoría 2: modelos y LoRA (models y engine, que contiene ComfyUI y puede incluir modelos) =====
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "¿Quieres BORRAR también los modelos y LoRA descargados por Nexusjutsu y su motor de IA (pueden ser decenas de GB)?$\r$\n$\r$\nPor defecto la respuesta es «No»: se conservan. Las carpetas de modelos de OTROS discos o ubicaciones nunca se tocan." /SD IDNO IDNO nx_sin_modelos
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "CONFIRMACIÓN FINAL. Se borrarán de forma PERMANENTE (sin papelera) estas carpetas:$\r$\n$\r$\n$NxDataDir\models$\r$\n$NxDataDir\engine$\r$\n$\r$\n¿Seguro que quieres borrar los modelos y LoRA? Tendrás que volver a descargarlos." /SD IDNO IDNO nx_sin_modelos
    !insertmacro NxBorrarSeguro "$NxDataDir\models" models
    !insertmacro NxBorrarSeguro "$NxDataDir\engine" engine
    StrCpy $NxBorroModelos "1"
    nx_sin_modelos:

    ; Solo si se borró TODO se retiran el marcador, la carpeta (vacía) y el puntero del registro; si se conservó algo, el
    ; puntero y el marcador se mantienen para que una reinstalación lo reencuentre. Sin RMDir /r.
    ${If} $NxBorroPersonales == "1"
    ${AndIf} $NxBorroModelos == "1"
      Delete "$NxDataDir\${NX_MARCADOR}"
      RMDir "$NxDataDir"
      DeleteRegKey HKCU "Software\Nexusjutsu"
    ${EndIf}
    nx_conservar:
  ${EndIf}
!macroend
