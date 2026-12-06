param(
  [int]$Port = 4173
)

Write-Host "PULSE web game: http://localhost:$Port"
python -m http.server $Port
