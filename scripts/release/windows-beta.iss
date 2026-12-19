#define Product "Felzy Beta"
[Setup]
AppId=com.timstephens24.felzy.windows.beta
AppName={#Product}
AppVersion={#Version}
AppPublisher=Felzy
VersionInfoVersion=1.0.0.{#Build}
DefaultDirName={localappdata}\Programs\{#Product}
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
SetupIconFile={#Payload}\resources\app\icon.ico
UninstallDisplayIcon={app}\resources\app\icon.ico
OutputDir={#Output}
OutputBaseFilename=Felzy-Beta-{#Version}-windows-x64-Setup
Compression=lzma2/fast
SolidCompression=yes
UsePreviousTasks=no
CloseApplications=yes
RestartApplications=no
#ifdef SmokeTest
Uninstallable=no
CreateAppDir=yes
UsePreviousAppDir=no
#endif

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#Payload}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
#ifdef SmokeTest
#define Programs "{app}\TestStart"
#define Desktop "{app}\TestDesktop"
#else
#define Programs "{userprograms}"
#define Desktop "{userdesktop}"
#endif
Name: "{#Programs}\{#Product}"; Filename: "{app}\Felzy Beta.exe"; WorkingDir: "{app}"; IconFilename: "{app}\resources\app\icon.ico"
Name: "{#Desktop}\{#Product}"; Filename: "{app}\Felzy Beta.exe"; WorkingDir: "{app}"; IconFilename: "{app}\resources\app\icon.ico"; Tasks: desktopicon

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Target: String;
  Find: TFindRec;
begin
  Result := '';
  Target := ExpandConstant('{app}');
  if DirExists(Target) and FindFirst(Target + '\*', Find) then
  try
    repeat
      if (Find.Name <> '.') and (Find.Name <> '..') then begin
        if not (FileExists(Target + '\Felzy Beta.exe') and
                FileExists(Target + '\resources\app\package.json')) then
          Result := 'This folder already contains files from another application.';
        Break;
      end;
    until not FindNext(Find);
  finally
    FindClose(Find);
  end;
end;
