// Windows PowerShell 5.1. Playlist titles and the selected path travel only
// through JSON on stdin/stdout, never through an interpolated command line.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { UploadError } from "./flac.mjs";

export const picker = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$inputData = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$form = [Windows.Forms.Form]::new()
$form.Text = '网易云音乐  ·  上传本地 FLAC'
$form.Font = [Drawing.Font]::new('Microsoft YaHei UI',10)
$form.ClientSize = [Drawing.Size]::new(538,305)
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.StartPosition = 'CenterScreen'
$form.AutoScaleMode = 'Dpi'
function New-UploadControl($type, $caption, $x, $y, $width, $height) {
  $control = New-Object -TypeName ('System.Windows.Forms.' + $type)
  $control.Text = $caption
  $control.SetBounds($x, $y, $width, $height)
  $form.Controls.Add($control)
  return $control
}
$account = New-UploadControl 'Label' ('网易云账号    ' + $inputData.name) 22 18 490 26
$account.UseMnemonic = $false
$account.AutoEllipsis = $true
$path = New-UploadControl 'TextBox' '' 24 61 377 30
$path.ReadOnly = $true
$browse = New-UploadControl 'Button' '选择文件…' 412 58 101 32
$label = New-UploadControl 'Label' '上传到我的云盘后' 21 108 400 25
$target = New-UploadControl 'ComboBox' '' 24 136 489 32
$target.DropDownStyle = 'DropDownList'
foreach ($title in $inputData.options) { [void]$target.Items.Add([string]$title) }
$target.SelectedIndex = 0
$note = New-UploadControl 'Label' '仅上传你有权保存的本地 FLAC。保留原文件和标签，不转码。' 21 191 495 48
$cancel = New-UploadControl 'Button' '取消' 300 245 90 36
$cancel.DialogResult = 'Cancel'
$form.CancelButton = $cancel
$ok = New-UploadControl 'Button' '上传到云盘' 400 245 113 36
$ok.Enabled = $false
$ok.DialogResult = 'OK'
$browse.Add_Click({
  $file = [Windows.Forms.OpenFileDialog]::new()
  $file.Title = '选择有权上传的本地无损文件'
  $file.Filter = 'FLAC 音频|*.flac'
  $file.DereferenceLinks = $false
  if ($file.ShowDialog($form) -eq 'OK') {
    $filePath = $file.FileName
    if ($filePath -notmatch '^[A-Za-z]:\\' -or [IO.DriveInfo]::new([IO.Path]::GetPathRoot($filePath)).DriveType -notin @('Fixed','Removable')) {
      [void][Windows.Forms.MessageBox]::Show('请选择本机磁盘上的文件。')
    } else {
      $path.Text = $filePath
      $path.SelectionStart = $path.Text.Length
      $path.ScrollToCaret()
      $ok.Enabled = $true
    }
  }
  $file.Dispose()
})
if ($form.ShowDialog() -eq 'OK' -and $ok.Enabled) {
  [Console]::WriteLine((ConvertTo-Json -Compress -InputObject @{path=$path.Text; index=$target.SelectedIndex}))
}
$form.Dispose()
`;

export function choose(name, options) {
  const shell = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const result = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-STA", "-Command", picker], {
    windowsHide: true, encoding: "utf8", input: JSON.stringify({ name, options }),
  });
  if (result.status !== 0) throw new UploadError("无法打开 Windows 文件选择窗口。");
  const output = result.stdout.trim();
  return output ? JSON.parse(output) : null;
}
