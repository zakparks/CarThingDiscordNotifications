# Prints new Windows toast notifications as JSON, one per line, using
# Windows.UI.Notifications.Management.UserNotificationListener.
#
# Polls on purpose: the NotificationChanged event needs a packaged (MSIX) app.
# Exits when stdin closes, so it cannot outlive the DeskThing app that started it.
param(
  [int]$PollMs = 750,
  # Comma separated. Only notifications from apps whose name contains one of these are printed.
  [string]$Apps = 'Discord'
)
$ErrorActionPreference = 'Stop'
$out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), (New-Object System.Text.UTF8Encoding($false)))
$out.AutoFlush = $true
function Write-Event($o) { $out.WriteLine((ConvertTo-Json $o -Compress -Depth 4)) }

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [void][Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications.Management, ContentType = WindowsRuntime]
  [void][Windows.UI.Notifications.UserNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  function Wait-Async($op, [Type]$type) {
    $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
    if (-not $t.Wait(10000)) { throw 'Windows did not answer in time' }
    $t.Result
  }

  $listener = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
  $access = $listener.GetAccessStatus()
  if ("$access" -ne 'Allowed') {
    $access = Wait-Async ($listener.RequestAccessAsync()) ([Windows.UI.Notifications.Management.UserNotificationListenerAccessStatus])
  }
  if ("$access" -ne 'Allowed') { Write-Event @{ type = 'denied' }; exit 2 }

  $wanted = @($Apps.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  $listType = [System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]]
  $toastKind = [Windows.UI.Notifications.NotificationKinds]::Toast
  $stdin = [Console]::OpenStandardInput()
  $buffer = New-Object byte[] 64
  $read = $stdin.ReadAsync($buffer, 0, 64)
  $seen = @{}
  $first = $true
  $failures = 0

  while ($true) {
    if ($read.IsCompleted) {
      if ($read.IsFaulted -or $read.Result -eq 0) { exit 0 }
      $read = $stdin.ReadAsync($buffer, 0, 64)
    }

    try {
      $all = Wait-Async ($listener.GetNotificationsAsync($toastKind)) $listType
      $failures = 0
    } catch {
      $failures++
      if ($failures -ge 5) { throw }
      Start-Sleep -Milliseconds 1000
      continue
    }

    $now = @{}
    foreach ($n in $all) {
      $key = "$($n.Id)-$($n.CreationTime.UtcTicks)"
      $now[$key] = $true
      if ($seen.ContainsKey($key)) { continue }
      try {
        $name = $n.AppInfo.DisplayInfo.DisplayName
        # Phone Link mirrors the phone's Discord, which would double every message.
        if ($n.AppInfo.AppUserModelId -like 'Microsoft.YourPhone*') { continue }
        $match = $false
        foreach ($w in $wanted) { if ($name.IndexOf($w, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $match = $true } }
        if (-not $match) { continue }
        $texts = @()
        foreach ($binding in $n.Notification.Visual.Bindings) {
          foreach ($t in $binding.GetTextElements()) { $texts += [string]$t.Text }
        }
        Write-Event @{
          type = 'toast'; id = $key; app = $name; texts = @($texts)
          time = $n.CreationTime.ToUnixTimeMilliseconds(); existing = $first
        }
      } catch [System.IO.IOException] { exit 0 }
      catch { } # A notification can vanish, or its app be uninstalled, while we read it.
    }
    $seen = $now
    if ($first) { Write-Event @{ type = 'ready' }; $first = $false }
    Start-Sleep -Milliseconds $PollMs
  }
} catch {
  try { Write-Event @{ type = 'error'; message = "$($_.Exception.Message)" } } catch { }
  exit 1
}
