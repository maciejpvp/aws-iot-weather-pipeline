import { useSyncExternalStore } from "react";
const en = {
  Świat: "World",
  Europa: "Europe",
  "Poziom mapy": "Map level",
  "Ostatnia obserwacja · czas w Warszawie": "Last observation · Warsaw time",
  Odśwież: "Refresh",
  Wyloguj: "Sign out",
  "Szczegóły lokalizacji": "Location details",
  "Szczegóły pomiaru": "Reading details",
  "Brak połączenia z serwerem pomiarów.":
    "Cannot connect to the sensor server.",
  "Nie udało się pobrać modelu globalnego.": "Failed to load the global model.",
  "Oczekiwanie na pomiary…": "Waiting for readings…",
  "Brak nowych pomiarów od ponad 3 minut.":
    "No new readings for over 3 minutes.",
  "Pobieranie pomiarów": "Loading readings",
  "Model globalny": "Global model",
  "Widok mapy": "Map view",
  "Środek mapy": "Map center",
  "Nie udało się wczytać pomiarów.": "Unable to load readings.",
  "Brak dostępnych pomiarów.": "No readings available.",
  "Przybliż mapę lub wybierz punkt, aby zobaczyć pomiary stacji IoT.":
    "Zoom in or select a point to see station readings.",
  "Brak pomiarów stacji IoT w tym widoku.": "No station readings in this view.",
  "Spróbuj ponownie": "Try again",
  "Pokaż Europę": "Show Europe",
  Wstecz: "Back",
  Dalej: "Next",
  "Źródła danych": "Data sources",
  "Pomiary symulowane.": "Simulated readings.",
  Lokalizacje: "Locations",
  Granice: "Boundaries",
  i: "and",
  "Czas w Warszawie. Smugi wskazują, dokąd wieje wiatr. Zmianę temperatury liczymy od początku przedziału.":
    "Times are shown in Warsaw time. Trails show where the wind is blowing. Temperature change is relative to the start of the selected period.",
  "Mapa obserwacji": "Observation map",
  "Nie udało się otworzyć sesji.": "Unable to start a session.",
  "Kraj / terytorium": "Country / territory",
  Miasto: "City",
  Dzielnica: "District",
  Ulica: "Street",
  Stacja: "Station",
  "Wybierz lokalizację": "Choose location",
  Stacje: "Stations",
  "Stary pomiar": "Old reading",
  Pomiar: "Reading",
  Temperatura: "Temperature",
  "Średnia temperatura": "Average temperature",
  od: "since",
  "Brak porównania": "No comparison",
  "Maks.": "Max.",
  Wiatr: "Wind",
  Kierunek: "Direction",
  "Zmienny / cisza": "Variable / calm",
  Wilgotność: "Humidity",
  Opady: "Rain",
  "Brak pomiaru": "No reading",
  Ciśnienie: "Pressure",
  "Pokaż miasta": "Show cities",
  "Pokaż dzielnice": "Show districts",
  "Pokaż ulice": "Show streets",
  "Pokaż stacje": "Show stations",
  "Wiatr w stronę drugiego miasta": "Wind towards the second city",
  "Temperatura u celu wzrosła o": "Temperature at the destination rose by",
  "Zbieżność nie przesądza o przyczynie zmiany.":
    "This correlation does not establish a cause.",
  "Historia pomiarów": "Reading history",
  Zatrzymaj: "Pause",
  "Odtwórz historię": "Play history",
  "Poprzedni pomiar": "Previous reading",
  "Brak danych": "No data",
  Ostatni: "Latest",
  Historia: "History",
  "Następny pomiar": "Next reading",
  "Oś czasu": "Timeline",
  "Brak pomiarów": "No readings",
  "Zakres historii": "History range",
  "Na żywo": "Live",
  "Historia temperatury": "Temperature history",
  "Temperatura w czasie": "Temperature over time",
  Zmiana: "Change",
  "Zmiana temperatury": "Temperature change",
  "Prędkość wiatru": "Wind speed",
  "Kolory warstwy": "Layer shading",
  "Cząsteczki wiatru": "Wind particles",
  "Stacje IoT": "IoT stations",
  "Nie udało się wczytać mapy bazowej.": "Unable to load the base map.",
  "Pobieranie danych": "Loading data",
  "Warstwa pogodowa": "Weather layer",
  Przybliż: "Zoom in",
  Oddal: "Zoom out",
  "Cała Polska": "Show Poland",
  Język: "Language",
  "Ciemny motyw": "Dark theme",
  "Jasny motyw": "Light theme",
  "Mapa pomiarów": "Observation map",
} as const;
export type Language = "pl" | "en";
export let language: Language = "pl";
export function t(key: keyof typeof en) {
  return language === "en" ? en[key] : key;
}
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useLanguage() {
  return useSyncExternalStore(subscribe, () => language);
}
function apply(next: Language) {
  language = next;
  document.documentElement.lang = next;
  document.title = "Open Weather · " + t("Mapa pomiarów");
  listeners.forEach((fn) => fn());
}
export function setLanguage(next: Language) {
  apply(next);
  try {
    localStorage.setItem("weather.language", next);
  } catch {
    /* Session only */
  }
}
try {
  if (localStorage.getItem("weather.language") === "en") apply("en");
} catch {
  /* Default to Polish */
}
