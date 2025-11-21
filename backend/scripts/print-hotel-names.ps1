param(
  [string]$AirportCode = "HND",
  [string]$Lat = "",
  [string]$Lng = "",
  [string]$CheckIn = (Get-Date).AddDays(21).ToString('yyyy-MM-dd'),
  [string]$CheckOut = (Get-Date).AddDays(24).ToString('yyyy-MM-dd'),
  [int]$Guests = 1,
  [int]$RadiusKm = 30,
  [string]$BaseUrl = "http://localhost:4000"
)

$qs = @{}
if ($Lat -and $Lng) {
  $qs.lat = $Lat
  $qs.lng = $Lng
  if ($RadiusKm -gt 0) { $qs.radiusKm = $RadiusKm }
}
if ($AirportCode) { $qs.airportCode = $AirportCode }
$qs.checkInDate = $CheckIn
$qs.checkOutDate = $CheckOut
$qs.guests = $Guests

# Build querystring
$parts = @()
foreach ($k in $qs.Keys) {
  $parts += ("{0}={1}" -f [uri]::EscapeDataString($k), [uri]::EscapeDataString([string]$qs[$k]))
}
$qsStr = [string]::Join('&', $parts)

$uri = "$BaseUrl/api/travel/hotels/names?$qsStr"
Write-Host "GET $uri" -ForegroundColor Cyan

try {
  $resp = Invoke-WebRequest -Uri $uri -UseBasicParsing -Headers @{ 'Accept' = 'application/json' }
  $json = $resp.Content | ConvertFrom-Json
  $names = @()
  if ($json -and $json.data) { $names = $json.data }
  Write-Host ("count=" + $names.Count)
  foreach ($n in $names) { Write-Host "- $n" }
} catch {
  Write-Error $_
  exit 1
}
