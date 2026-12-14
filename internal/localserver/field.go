package localserver

import (
	"encoding/json"
	"math"
	"net/http"
	"strconv"
	"time"

	"weatheriot/internal/mapdata"
)

// The standalone demo supplies a coarse global background, independent of IoT
// measurements. Longitude is periodic, including at the international date line.
type cell [4]float64 // Celsius, east/north km/h, mm/h

func model(lon, lat, hours float64) cell {
	x, y := lon*math.Pi/180, lat*math.Pi/180
	season := math.Cos(2 * math.Pi * (hours/24 - 200) / 365.2425)
	day := math.Cos(2*math.Pi*(hours-14)/24 + x)
	wave := 6*x - .034*hours + 2*math.Sin(5*y+hours/17)
	front := 14*x + 8*y - .122*hours + 2*math.Cos(wave)
	moisture := math.Sin(front)*.42 + math.Cos(wave-3*y)*.38 + .2*math.Sin(27*x+13*y-hours/4)
	t := 27 - 34*math.Pow(math.Sin(y), 2) + 14*season*math.Sin(y) + 3*day + 4*math.Sin(wave) - 2*moisture
	east := -9*math.Cos(4*y) + 15*math.Cos(wave) + 5*math.Sin(front)
	north := 13*math.Sin(wave) + 7*math.Cos(front)
	rain := 24 * math.Pow(max(0, moisture-.22), 2)
	round := func(v float64) float64 { return math.Round(v*10) / 10 }
	return cell{round(t), round(east), round(north), round(rain)}
}

// Each Web Mercator tile includes its edge samples so adjacent tiles agree.
func serveField(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	z, ez := strconv.Atoi(q.Get("z"))
	x, ex := strconv.Atoi(q.Get("x"))
	y, ey := strconv.Atoi(q.Get("y"))
	at, et := strconv.ParseInt(q.Get("at"), 10, 64)
	age := time.Since(time.UnixMilli(at))
	if ez != nil || ex != nil || ey != nil || et != nil || z < 0 || z > 19 || x < 0 || y < 0 || x >= 1<<z || y >= 1<<z || age < -time.Minute || age > mapdata.History+time.Minute {
		http.Error(w, "invalid weather tile", 400)
		return
	}
	// Resolve narrow precipitation bands even at the world overview.
	steps := max(48, 144>>z)
	n := math.Exp2(float64(z))
	cells := make([]cell, 0, (steps+1)*(steps+1))
	for row := 0; row <= steps; row++ {
		v := (float64(y) + float64(row)/float64(steps)) / n
		lat := math.Atan(math.Sinh(math.Pi*(1-2*v))) * 180 / math.Pi
		for col := 0; col <= steps; col++ {
			u := (float64(x) + float64(col)/float64(steps)) / n
			cells = append(cells, model(u*360-180, lat, float64(at)/3600000))
		}
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, max-age=600")
	json.NewEncoder(w).Encode(cells)
}
