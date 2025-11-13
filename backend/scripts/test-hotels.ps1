$ErrorActionPreference = 'Stop'
$u1 = 'http://localhost:4000/api/travel/hotels?mode=unified&airportCode=NRT&checkInDate=2025-12-24&checkOutDate=2025-12-27&guests=2'
$u2 = 'http://localhost:4000/api/travel/hotels?mode=unified&lat=35.776&lng=140.318&radiusKm=50&checkInDate=2025-12-24&checkOutDate=2025-12-27&guests=2'
$u3 = 'http://localhost:4000/api/travel/hotels?mode=unified&airportCode=HND&checkInDate=2025-12-24&checkOutDate=2025-12-27&guests=2'
$u4 = 'http://localhost:4000/api/travel/hotels?mode=unified&lat=35.6804&lng=139.7690&radiusKm=50&checkInDate=2025-12-24&checkOutDate=2025-12-27&guests=2'
$u5 = 'http://localhost:4000/api/travel/hotels?mode=unified&airportCode=CDG&checkInDate=2025-12-24&checkOutDate=2025-12-27&guests=2'
$u6 = 'http://localhost:4000/api/travel/hotels?mode=unified&lat=48.8566&lng=2.3522&radiusKm=50&checkInDate=2025-12-24&checkOutDate=2025-12-27&guests=2'

function Test-Url($url){
  try {
    Write-Host "GET $url" -ForegroundColor Cyan
    $resp = Invoke-RestMethod -Uri $url -Headers @{Accept='application/json'} -Method GET
    $items = $resp.data
    $count = ($items | Measure-Object).Count
    Write-Host ("count=" + $count)
    if($count -gt 0){
      $first = $items[0]
      Write-Host ("sample: name='" + $first.name + "' price=" + [string]$first.price + " currency=" + [string]$first.currency)
    }
  }
  catch {
    Write-Host ("error: " + $_.Exception.Message) -ForegroundColor Red
  }
}

Test-Url $u1
Test-Url $u2
Test-Url $u3
Test-Url $u4
Test-Url $u5
Test-Url $u6
