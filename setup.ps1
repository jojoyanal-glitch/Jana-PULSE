$ErrorActionPreference = "Stop"

Write-Host "Creating Python 3.11 virtual environment..."
py -3.11 -m venv .venv
& .\.venv\Scripts\python.exe -m pip install --upgrade pip
& .\.venv\Scripts\python.exe -m pip install -r requirements.txt

New-Item -ItemType Directory -Force .\models | Out-Null
$modelUrl = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
$modelPath = Join-Path (Get-Location) "models\hand_landmarker.task"
if (-not (Test-Path $modelPath)) {
  Write-Host "Downloading the official MediaPipe Hand Landmarker model..."
  Invoke-WebRequest -Uri $modelUrl -OutFile $modelPath
}

Write-Host "Setup complete. Launch with .\run.ps1"
