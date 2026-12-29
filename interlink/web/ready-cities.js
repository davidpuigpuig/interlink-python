// The cities that are always in the list of pins, unticked until the user wants them. Their names and places are those of the city
// search, so that one found there, or in a link or a file, is the same pin.

const CITIES = [
  { name: "Barcelona", lat: 41.39, lon: 2.16 },
  { name: "Madrid", lat: 40.42, lon: -3.7 },
  { name: "Tokyo", lat: 35.69, lon: 139.69 },
  { name: "New York City", lat: 40.71, lon: -74.01 },
  { name: "Beijing", lat: 39.91, lon: 116.4 },
  { name: "Sydney", lat: -33.87, lon: 151.21 },
  { name: "San Francisco", lat: 37.77, lon: -122.42 },
  { name: "New Delhi", lat: 28.64, lon: 77.22 },
  { name: "Moscow", lat: 55.75, lon: 37.62 },
  { name: "Nairobi", lat: -1.28, lon: 36.82 },
];

export const isSamePlace = (one, other) => one.name === other.name && one.lat === other.lat && one.lon === other.lon;

/** Whether a pin is one of these cities, which cannot be renamed or removed. */
export const isReadyCity = (pin) => CITIES.some((city) => isSamePlace(city, pin));

/** These pins, and after them the cities that are not there yet. */
export const withCities = (pins) => [...pins, ...CITIES.filter((city) => !pins.some((pin) => isSamePlace(city, pin))).map((city) => ({ ...city, dish: true, selected: false }))];

/** Without the cities that nobody has touched, which a file does not need. */
export const withoutIdleCities = (pins) => pins.filter((pin) => pin.selected || !pin.dish || !isReadyCity(pin));
