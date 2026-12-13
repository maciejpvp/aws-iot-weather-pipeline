package simulate

import (
	_ "embed"
	"encoding/csv"
	"fmt"
	"math"
	"strconv"
	"strings"
)

const DefaultCount = 15000
const MaxCount = 30000

//go:embed europe.csv
var europe string

// Europe interleaves the Polish network with rounds through European cities.
// A smaller sweep is a prefix of a larger one, with stable IDs and positions.
func Europe(count int) ([]Site, error) {
	if count < 1 || count > MaxCount {
		return nil, fmt.Errorf("expected 1..%d European stations", MaxCount)
	}
	polish, err := Urban(3000)
	if err != nil {
		return nil, err
	}
	rows, err := csv.NewReader(strings.NewReader(europe)).ReadAll()
	if err != nil {
		return nil, err
	}
	centres := make([]Site, len(rows)-1)
	for i, row := range rows[1:] {
		c := &centres[i]
		c.Country, c.City = row[0], row[1]
		for j, dst := range []*float64{&c.Latitude, &c.Longitude, &c.elevation} {
			*dst, err = strconv.ParseFloat(row[j+2], 64)
			if err != nil {
				return nil, err
			}
		}
	}
	sites := make([]Site, count)
	foreign := 0
	for i := range sites {
		if i%5 == 0 && i/5 < len(polish) {
			sites[i] = polish[i/5]
			sites[i].Country = "PL"
			continue
		}
		sites[i] = centres[foreign%len(centres)].instrument(foreign / len(centres))
		foreign++
	}
	return sites, nil
}

// Four sectors, three streets per sector. Distances are in kilometres in
// the local tangent plane, so longitude offsets scale with latitude.
func (s Site) instrument(n int) Site {
	district, street, slot := n%4, n/4%3, n/12
	s.ID = fmt.Sprintf("eu-%s-%s-%03d", strings.ToLower(s.Country), s.City, n+1)
	s.District = fmt.Sprintf("Sektor %d", district+1)
	s.Street = fmt.Sprintf("Ulica %d", street+1)
	s.bias = math.Sin(7*s.Latitude + 13*s.Longitude + float64(n))
	scale := 1.
	switch s.Country {
	case "VA", "MC", "GI":
		scale = .07
	case "SM", "LI", "AD", "MT", "GG", "JE":
		scale = .32
	}
	angle := float64(district)*math.Pi/2 + s.Longitude
	cross := float64(street-1) * .68
	along := 2.1 + .095*float64(slot-2)
	east := along*math.Cos(angle) - cross*math.Sin(angle)
	north := along*math.Sin(angle) + cross*math.Cos(angle)
	s.Longitude += scale * east / (111 * math.Cos(s.Latitude*math.Pi/180))
	s.Latitude += scale * north / 111
	return s
}
