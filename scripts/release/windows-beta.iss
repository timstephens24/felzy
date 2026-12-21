#ifdef Stable
#define Product "Felzy"
#define EditionId "com.timstephens24.felzy.windows"
#define FilePrefix "Felzy"
#else
#define Product "Felzy Beta"
#define EditionId "com.timstephens24.felzy.windows.beta"
#define FilePrefix "Felzy-Beta"
#endif
[Setup]
AppId={#EditionId}
AppVerName={#Product}
UninstallDisplayName={#Product}
WizardSmallImageFile={#Header}
AppName={#Product}
AppVersion={#Version}
AppPublisher=Felzy
VersionInfoVersion={#NumericVersion}.{#Build}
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
OutputBaseFilename={#FilePrefix}-{#Version}-windows-x64-Setup
Compression=lzma2/fast
SolidCompression=yes
#ifdef SmokeTest
UsePreviousTasks=no
#else
UsePreviousTasks=yes
#endif
CloseApplications=yes
RestartApplications=no
#ifdef SmokeTest
Uninstallable=no
CreateAppDir=yes
UsePreviousAppDir=no
#endif

[Tasks]
Name: starticon; Description: "Create a Start menu shortcut"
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
Name: "{#Programs}\{#Product}"; Filename: "{app}\{#Product}.exe"; WorkingDir: "{app}"; IconFilename: "{app}\resources\app\icon.ico"; Tasks: starticon
Name: "{#Desktop}\{#Product}"; Filename: "{app}\{#Product}.exe"; WorkingDir: "{app}"; IconFilename: "{app}\resources\app\icon.ico"; Tasks: desktopicon

[InstallDelete]
Type: files; Name: "{#Programs}\{#Product}.lnk"; Tasks: not starticon
Type: files; Name: "{#Desktop}\{#Product}.lnk"; Tasks: not desktopicon

[UninstallDelete]
#include Cleanup

[Code]
var
  StartBox, DesktopBox: TNewCheckBox;

// Use native checkboxes so the themed glyph and focus ring scale together.
function TaskBox(Offset: Integer; CaptionText: String): TNewCheckBox;
begin
  Result := TNewCheckBox.Create(WizardForm);
  Result.Parent := WizardForm.TasksList.Parent;
  Result.SetBounds(WizardForm.TasksList.Left + ScaleX(6),
    WizardForm.TasksList.Top + ScaleY(Offset),
    WizardForm.TasksList.Width - ScaleX(12), ScaleY(24));
  Result.Caption := CaptionText;
end;

procedure InitializeWizard;
begin
  WizardForm.TasksList.Visible := False;
  StartBox := TaskBox(4, 'Create a Start menu shortcut');
  DesktopBox := TaskBox(34, 'Create a desktop shortcut');
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpSelectTasks then begin
    StartBox.Checked := WizardIsTaskSelected('starticon');
    DesktopBox.Checked := WizardIsTaskSelected('desktopicon');
    WizardForm.ActiveControl := StartBox;
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Tasks: String;
begin
  Result := True;
  if (CurPageID = wpSelectTasks) and not WizardSilent then begin
    Tasks := '';
    if StartBox.Checked then Tasks := 'starticon';
    if DesktopBox.Checked then begin
      if Tasks <> '' then Tasks := Tasks + ',';
      Tasks := Tasks + 'desktopicon';
    end;
    WizardSelectTasks(Tasks);
  end;
end;

function GetFileAttributes(Path: String): LongWord;
  external 'GetFileAttributesW@kernel32.dll stdcall';

function SafeTree(Path: String; Upgrade: Boolean): Boolean;
var
  Find: TFindRec;
begin
  Result := False;
  if (GetFileAttributes(Path) and $400) <> 0 then Exit;
  if FindFirst(Path + '\*', Find) then
  try
    repeat
      if (Find.Name <> '.') and (Find.Name <> '..') then begin
        if (Find.Attributes and $400) <> 0 then Exit;
        if (Find.Attributes and $10) <> 0 then begin
          if not SafeTree(Path + '\' + Find.Name, Upgrade) then Exit;
        end else if not Upgrade then Exit;
      end;
    until not FindNext(Find);
  finally
    FindClose(Find);
  end;
  Result := True;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Target: String;
  Upgrade: Boolean;
begin
  Result := '';
  Target := ExpandConstant('{app}');
  Upgrade := FileExists(Target + '\{#Product}.exe') and
             FileExists(Target + '\resources\app\package.json');
  if DirExists(Target) and not SafeTree(Target, Upgrade) then
    Result := 'This folder contains unrelated files or a redirected path.';
end;
