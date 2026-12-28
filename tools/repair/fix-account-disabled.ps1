$ErrorActionPreference = 'Stop'
try {
  $cpLine = (& cmd /c chcp) 2>$null
  if ($cpLine -match '65001') {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
  }
} catch {}
try { $Host.UI.RawUI.WindowTitle = '斑斑 2.2.0 启动失败修复工具' } catch {}

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class BanbanSqlite {
  [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
  public delegate int ExecCallback(IntPtr arg, int argc, IntPtr argv, IntPtr azColName);

  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl, CharSet = CharSet.Unicode)]
  public static extern int sqlite3_open16([MarshalAs(UnmanagedType.LPWStr)] string filename, out IntPtr db);

  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
  public static extern int sqlite3_exec(IntPtr db, [MarshalAs(UnmanagedType.LPUTF8Str)] string sql, ExecCallback callback, IntPtr arg, out IntPtr errmsg);

  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
  public static extern int sqlite3_busy_timeout(IntPtr db, int ms);

  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
  public static extern int sqlite3_close(IntPtr db);

  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
  public static extern void sqlite3_free(IntPtr ptr);

  static string PtrToStringUtf8(IntPtr p) {
    if (p == IntPtr.Zero) return null;
    int len = 0;
    while (Marshal.ReadByte(p, len) != 0) len++;
    byte[] buf = new byte[len];
    Marshal.Copy(p, buf, 0, len);
    return Encoding.UTF8.GetString(buf);
  }

  public static string[][] Query(IntPtr db, string sql) {
    var rows = new List<string[]>();
    ExecCallback cb = (arg, argc, argv, azColName) => {
      var vals = new string[argc];
      for (int i = 0; i < argc; i++) {
        IntPtr p = Marshal.ReadIntPtr(argv, i * IntPtr.Size);
        vals[i] = PtrToStringUtf8(p);
      }
      rows.Add(vals);
      return 0;
    };
    IntPtr errmsg;
    int rc = sqlite3_exec(db, sql, cb, IntPtr.Zero, out errmsg);
    GC.KeepAlive(cb);
    if (rc != 0) {
      string msg = errmsg != IntPtr.Zero ? PtrToStringUtf8(errmsg) : ("Sqlite error code " + rc);
      if (errmsg != IntPtr.Zero) sqlite3_free(errmsg);
      throw new Exception(msg);
    }
    return rows.ToArray();
  }

  public static void Exec(IntPtr db, string sql) {
    Query(db, sql);
  }
}
'@

function Wait-BanbanClosed {
  while ($true) {
    $running = Get-Process -Name 'ds-banban','banban' -ErrorAction SilentlyContinue
    if (-not $running) { return }
    Write-Host '[提示] 检测到斑斑正在运行，请先完全退出斑斑（包括右下角系统托盘图标）。' -ForegroundColor Yellow
    Read-Host '退出后请按回车键重新检测（按 Ctrl+C 可取消）' | Out-Null
  }
}

function Open-Sqlite([string]$path) {
  $db = [IntPtr]::Zero
  $rc = [BanbanSqlite]::sqlite3_open16($path, [ref]$db)
  if ($rc -ne 0 -or $db -eq [IntPtr]::Zero) {
    if ($db -ne [IntPtr]::Zero) { [BanbanSqlite]::sqlite3_close($db) | Out-Null }
    throw "打开数据库失败（错误码 $rc）"
  }
  [BanbanSqlite]::sqlite3_busy_timeout($db, 5000) | Out-Null
  return $db
}

function Close-Sqlite($db) {
  if ($db -ne [IntPtr]::Zero) {
    [BanbanSqlite]::sqlite3_close($db) | Out-Null
  }
}

if ($args.Count -ge 1 -and -not [string]::IsNullOrWhiteSpace($args[0])) {
  $dbPath = $args[0]
  $usingDefault = $false
} else {
  $dbPath = Join-Path $env:APPDATA 'ds-banban\resources\system.sqlite'
  $usingDefault = $true
}

Write-Host '============================================================'
Write-Host '  斑斑 2.2.0 启动失败修复工具（account.disabled）'
Write-Host '============================================================'
Write-Host ''

if (-not (Test-Path -LiteralPath $dbPath -PathType Leaf)) {
  Write-Host "[错误] 找不到数据库文件：$dbPath" -ForegroundColor Red
  Write-Host '请确认已安装斑斑，或把数据库文件路径作为参数传给本脚本。'
  exit 1
}
if (-not (Test-Path -LiteralPath (Join-Path $env:WINDIR 'System32\winsqlite3.dll'))) {
  Write-Host '[错误] 当前系统缺少 winsqlite3.dll，无法执行修复，请联系技术支持。' -ForegroundColor Red
  exit 1
}

if ($usingDefault) {
  Wait-BanbanClosed
}

Write-Host '[1/3] 正在检查 account 表...'
$fixRc = 0
$needsFix = $false
$nullCount = 0
$backup = $null
$db = [IntPtr]::Zero
try {
  $db = Open-Sqlite $dbPath

  $tableRows = [BanbanSqlite]::Query($db, "SELECT name FROM sqlite_master WHERE type='table' AND lower(name)='account' LIMIT 1")
  if ($tableRows.Length -eq 0) {
    Write-Host '      当前数据库中没有 account 表，无需执行此修复。'
    $fixRc = 3
  } else {
    $colRows = [BanbanSqlite]::Query($db, "PRAGMA table_info('account')")
    $hasDisabled = $false
    $disabledNotNull = $false
    foreach ($row in $colRows) {
      if ($row.Length -ge 4 -and $row[1] -eq 'disabled') {
        $hasDisabled = $true
        $disabledNotNull = ([string]$row[3] -eq '1')
      }
    }

    if (-not $hasDisabled) {
      Write-Host '      account 表中不存在 disabled 列，无需执行此修复。'
      $fixRc = 2
    } else {
      $nullRows = [BanbanSqlite]::Query($db, "SELECT COUNT(*) FROM account WHERE disabled IS NULL")
      $nullCount = [int64]$nullRows[0][0]
      Write-Host "      当前 account.disabled 为 NULL 的记录数：$nullCount"

      if ($nullCount -eq 0) {
        Write-Host '      没有需要回填的 NULL 数据。'
        if ($disabledNotNull) {
          Write-Host '      disabled 列已是非空约束，数据库状态正常。'
        }
      } else {
        $needsFix = $true
      }
    }
  }
}
catch {
  Write-Host ('[错误] 检查数据库失败：' + $_.Exception.Message) -ForegroundColor Red
  Write-Host '请确认斑斑已完全退出（包括系统托盘），然后重试。'
  $fixRc = 1
}
finally {
  Close-Sqlite $db
}

if ($fixRc -eq 0 -and $needsFix) {
  Write-Host ''
  Write-Host '[2/3] 正在备份数据库并修复...'
  $ts = Get-Date -Format 'yyyyMMdd-HHmmss'
  $backup = "$dbPath.bak-$ts"
  try {
    Copy-Item -LiteralPath $dbPath -Destination $backup -Force -ErrorAction Stop
    if (Test-Path -LiteralPath "$dbPath-wal") {
      Copy-Item -LiteralPath "$dbPath-wal" -Destination "$backup-wal" -Force -ErrorAction Stop
    }
  } catch {
    Write-Host ('[错误] 备份数据库失败，已中止修复：' + $_.Exception.Message) -ForegroundColor Red
    Write-Host '请确认磁盘空间充足，且斑斑已完全退出后重试。'
    exit 1
  }
  Write-Host "      已备份到：$backup"

  $db2 = [IntPtr]::Zero
  try {
    $db2 = Open-Sqlite $dbPath
    Write-Host '      正在将 NULL 的 disabled 回填为 0（表示未禁用）...'
    [BanbanSqlite]::Exec($db2, 'UPDATE "account" SET "disabled" = 0 WHERE "disabled" IS NULL')

    $afterRows = [BanbanSqlite]::Query($db2, "SELECT COUNT(*) FROM account WHERE disabled IS NULL")
    $afterCount = [int64]$afterRows[0][0]
    if ($afterCount -ne 0) {
      Write-Host "      [错误] 回填后仍存在 $afterCount 条 NULL 记录，请反馈给技术支持。" -ForegroundColor Red
      $fixRc = 1
    } else {
      Write-Host "      已修复 $nullCount 条记录，残余 NULL 记录数：0"
    }
  }
  catch {
    Write-Host ('[错误] 修复失败：' + $_.Exception.Message) -ForegroundColor Red
    Write-Host '请确认斑斑已完全退出（包括系统托盘），然后重试。'
    $fixRc = 1
  }
  finally {
    Close-Sqlite $db2
  }
}

if (-not $needsFix) {
  Write-Host ''
  Write-Host '[2/3] 无需修改数据库，跳过备份和修复。'
}

Write-Host ''
Write-Host '[3/3] 处理结果：'
if ($fixRc -eq 0) {
  if ($needsFix) {
    Write-Host '      修复完成，现在可以重新启动斑斑。' -ForegroundColor Green
  } else {
    Write-Host '      检查完成，数据库无需修复，现在可以重新启动斑斑。' -ForegroundColor Green
  }
} elseif ($fixRc -eq 2) {
  Write-Host '      未检测到 disabled 列，此数据库可能不需要该修复。' -ForegroundColor Yellow
} elseif ($fixRc -eq 3) {
  Write-Host '      未检测到 account 表，请确认数据库文件是否正确。' -ForegroundColor Yellow
} else {
  Write-Host '      修复失败，请确认斑斑已完全退出后重试，或联系技术支持。' -ForegroundColor Red
}
Write-Host ''
Write-Host "数据库文件：$dbPath"
if ($backup) {
  Write-Host "备份文件：$backup"
}
exit $fixRc
