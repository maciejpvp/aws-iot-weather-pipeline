import { Layer, Source } from "react-map-gl/maplibre";
import countries from "../areas/countries.geojson?url";
import cities from "../areas/cities.geojson?url";
import { citySize } from "./citySize";

import { landColor } from "./basemap";

type Props = {
  emulator: boolean;
  selected?: string;
  hovered?: string;
  localZoom?: number;
};

// An invisible fill lets MapLibre test the actual polygon, including holes.
// Filters change independently of the source and never receive sensor data.
export function Areas({ emulator, localZoom, selected, hovered }: Props) {
  const local = localZoom !== undefined;
  const name = local ? "cities" : "countries";
  const hoverOpacity = local ? (citySize(hovered, localZoom)?.opacity ?? 0) : 1;
  return (
    <Source
      id={name}
      type="geojson"
      data={local ? cities : countries}
      tolerance={0.25}
    >
      {emulator && !local && (
        <Layer
          id="emulator-land"
          type="fill"
          paint={{ "fill-color": landColor }}
        />
      )}
      {emulator && (
        <Layer
          id={name + "-base"}
          type="line"
          minzoom={local ? 7 : 0}
          paint={{
            "line-color": local ? "#aebfc3" : "#81999f",
            "line-width": local ? 0.85 : 1.3,
          }}
        />
      )}
      <Layer
        id={name + "-area"}
        type="fill"
        paint={{
          "fill-color": "#245d68",
          "fill-opacity": [
            "case",
            ["==", ["get", "path"], hovered ?? ""],
            0.15 * hoverOpacity,
            0,
          ],
        }}
      />
      <Layer
        id={name + "-outline"}
        type="line"
        filter={
          local
            ? ["==", "path", selected ?? ""]
            : ["in", "path", selected ?? "", hovered ?? ""]
        }
        layout={{ "line-join": "round", "line-cap": "round" }}
        paint={{
          "line-color": "#092e3b",
          "line-opacity": local
            ? (citySize(selected, localZoom)?.opacity ?? 0)
            : ["case", ["==", ["get", "path"], selected ?? ""], 1, 0.65],
          "line-width": local
            ? ["interpolate", ["linear"], ["zoom"], 5, 1.3, 9, 2.4]
            : ["case", ["==", ["get", "path"], selected ?? ""], 2.6, 1.6],
        }}
      />
    </Source>
  );
}
