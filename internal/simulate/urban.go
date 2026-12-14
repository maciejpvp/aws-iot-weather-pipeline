package simulate

import (
	"fmt"
	"math"
)

// Urban preserves unique device IDs but redistributes sensors around city
// centres. Addresses and offsets are illustrative, not geocoded locations.
func Urban(count int) ([]Site, error) {
	sites, err := Poland(3000)
	if err != nil {
		return nil, err
	}
	if count < 1 || count > len(sites) {
		return nil, fmt.Errorf("expected 1..%d stations", len(sites))
	}
	centres := make(map[string]Site)
	for _, site := range sites {
		if _, ok := centres[site.City]; !ok {
			centres[site.City] = site
		}
	}
	cities := [...]string{
		"warsaw", "gdansk", "krakow", "wroclaw", "poznan", "lodz", "szczecin", "lublin", "bialystok",
		"katowice", "rzeszow", "torun", "kielce", "olsztyn", "opole", "zielona-gora", "koszalin", "legnica",
	}

	streets := []string{"Lipowa", "Polna", "Ogrodowa", "Słoneczna", "Krótka", "Leśna"}
	for i := range sites[:count] {
		site := &sites[i]
		city := cities[i%len(cities)]
		centre, ok := centres[city]
		if !ok {
			return nil, fmt.Errorf("missing city centre %q", city)
		}
		site.City = centre.City
		site.elevation = centre.elevation
		districts := []string{"Centrum", "Północ", "Wschód", "Południe", "Zachód", "Stare Miasto"}
		switch site.City {
		case "warsaw":
			districts = []string{"Śródmieście", "Żoliborz", "Praga-Południe", "Mokotów", "Wola", "Ochota"}
		case "gdansk":
			districts = []string{"Śródmieście", "Wrzeszcz", "Stogi", "Orunia", "Siedlce", "Oliwa"}
		}
		n := i / len(cities)
		d, street := n%len(districts), n/len(districts)%len(streets)
		site.District, site.Street = districts[d], streets[street]
		if site.City == "warsaw" && d == 0 {
			site.Street = []string{"Marszałkowska", "Hoża", "Wilcza", "Chmielna", "Nowy Świat", "Poznańska"}[street]
		}
		// Separate districts, streets, then individual instruments on each street.
		lat := []float64{0, .05, 0, -.045, 0, -.032}[d]
		lon := []float64{0, -.02, .08, .01, -.075, -.05}[d]
		angle := float64(street) * math.Pi / 3
		offset := float64(n/(len(streets)*len(districts)) - 2)
		site.Latitude = centre.Latitude + lat + .009*math.Sin(angle) + .00035*offset
		site.Longitude = centre.Longitude + lon + .014*math.Cos(angle) + .001*offset
	}
	return sites[:count], nil
}
