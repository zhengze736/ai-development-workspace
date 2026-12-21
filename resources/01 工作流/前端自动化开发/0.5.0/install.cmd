@echo off
setlocal
node -e "const v = process.versions.node.split('.').map(Number); process.exit(v[0] > 22 || (v[0] === 22 && v[1] >= 12) ? 0 : 1)"
if errorlevel 1 (
  echo Install Node.js 22.12 or newer, then reopen this installer.
  pause
  exit /b 1
)
node "%~dp0scripts\manage.mjs" install
if errorlevel 1 (
  echo Setup stopped. Review the message above.
  pause
  exit /b 1
)
echo Ready. Open your project in Codex and ask $frontend-task-workflow to complete a task.
pause
