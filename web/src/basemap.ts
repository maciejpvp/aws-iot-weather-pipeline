import type { StyleSpecification } from "maplibre-gl";

// Only request features useful at the current observation scale. Keep the
// style object stable so telemetry and camera updates never reload the map.
const theme = getComputedStyle(document.documentElement);
const color = (token: string) =>
  theme.getPropertyValue("--map-" + token).trim();
export const emulatorBasemap: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [
    {
      id: "water",
      type: "background",
      paint: { "background-color": color("water") },
    },
  ],
};
export const landColor = color("land");
const vector = { source: "planet" };
const label = {
  "text-color": color("label"),
  "text-halo-color": color("land"),
  "text-halo-width": 1.5,
};
export function basemap(language: "pl" | "en"): StyleSpecification {
  return {
    version: 8,
    sources: {
      planet: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    layers: [
      {
        id: "land",
        type: "background",
        paint: { "background-color": color("land") },
      },
      {
        id: "parks",
        type: "fill",
        ...vector,
        "source-layer": "landcover",
        minzoom: 7,
        filter: ["in", "class", "wood", "grass"],
        paint: { "fill-color": "#dae5d9", "fill-opacity": 0.65 },
      },
      {
        id: "water",
        type: "fill",
        ...vector,
        "source-layer": "water",
        paint: {
          "fill-color": color("water"),
          "fill-outline-color": color("boundary"),
        },
      },
      {
        id: "rivers",
        type: "line",
        ...vector,
        "source-layer": "waterway",
        minzoom: 8,
        paint: {
          "line-color": "#c3d6dc",
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.6, 16, 2],
        },
      },
      {
        id: "buildings",
        type: "fill",
        ...vector,
        "source-layer": "building",
        minzoom: 14,
        paint: { "fill-color": "#d6dbd8", "fill-outline-color": "#c2cac8" },
      },
      {
        id: "streets",
        type: "line",
        ...vector,
        "source-layer": "transportation",
        minzoom: 11,
        filter: [
          "in",
          "class",
          "secondary",
          "tertiary",
          "minor",
          "service",
          "path",
          "track",
        ],
        paint: {
          "line-color": "#fff",
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            11,
            0.6,
            15,
            3,
            18,
            10,
          ],
        },
      },
      {
        id: "roads",
        type: "line",
        ...vector,
        "source-layer": "transportation",
        minzoom: 6,
        filter: ["in", "class", "motorway", "trunk", "primary"],
        paint: {
          "line-color": "#c7cecb",
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            6,
            0.45,
            12,
            1.8,
            18,
            9,
          ],
        },
      },
      {
        id: "regions",
        type: "line",
        ...vector,
        "source-layer": "boundary",
        minzoom: 5,
        filter: ["in", "admin_level", 4, 6],
        paint: {
          "line-color": color("boundary"),
          "line-dasharray": [4, 3],
          "line-width": 0.9,
        },
      },
      {
        id: "borders",
        type: "line",
        ...vector,
        "source-layer": "boundary",
        filter: ["all", ["==", "admin_level", 2], ["!=", "maritime", 1]],
        paint: {
          "line-color": "#81999f",
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            1,
            0.8,
            5,
            1.4,
            10,
            2,
          ],
        },
      },
      {
        id: "places",
        type: "symbol",
        ...vector,
        "source-layer": "place",
        minzoom: 9,
        filter: [
          "step",
          ["zoom"],
          ["in", ["get", "class"], ["literal", ["city", "town"]]],
          12,
          [
            "in",
            ["get", "class"],
            ["literal", ["suburb", "quarter", "village"]],
          ],
        ],
        layout: {
          "text-field": [
            "coalesce",
            ["get", "name:" + language],
            ["get", "name"],
          ],
          "text-font": ["Noto Sans Regular"],
          "text-size": 12,
          "text-padding": 24,
        },
        paint: { ...label, "text-opacity": 0.8 },
      },
      {
        id: "street-names",
        type: "symbol",
        ...vector,
        "source-layer": "transportation_name",
        minzoom: 13,
        layout: {
          "symbol-placement": "line",
          "text-field": "{name}",
          "text-font": ["Noto Sans Regular"],
          "text-size": 11,
        },
        paint: label,
      },
    ],
  };
}
