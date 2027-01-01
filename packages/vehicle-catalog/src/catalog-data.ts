import {
  VehicleCatalogEntrySchema,
  type VehicleCatalogEntry,
} from "@packride/shared-types";

const RAW_CATALOG: VehicleCatalogEntry[] = [
  {
    id: "bmw-f-850-gs",
    brand: "BMW",
    model_name: "BMW F 850 GS",
    fuel_type: "gasolina_95",
    tank_capacity_l: 15,
    avg_consumption_l_100km: 4.2,
    category: "trail",
  },
  {
    id: "bmw-f-900-xr",
    brand: "BMW",
    model_name: "BMW F 900 XR",
    fuel_type: "gasolina_95",
    tank_capacity_l: 15.5,
    avg_consumption_l_100km: 4.2,
    category: "sport",
  },
  {
    id: "bmw-r-1250-gs",
    brand: "BMW",
    model_name: "BMW R 1250 GS",
    fuel_type: "gasolina_95",
    tank_capacity_l: 20,
    avg_consumption_l_100km: 4.75,
    category: "trail",
  },
  {
    id: "ducati-multistrada-v2",
    brand: "Ducati",
    model_name: "Ducati Multistrada V2",
    fuel_type: "gasolina_95",
    tank_capacity_l: 20,
    avg_consumption_l_100km: 5.9,
    category: "touring",
  },
  {
    id: "honda-africa-twin-crf1100l",
    brand: "Honda",
    model_name: "Honda Africa Twin CRF1100L",
    fuel_type: "gasolina_95",
    tank_capacity_l: 18.8,
    avg_consumption_l_100km: 4.9,
    category: "trail",
  },
  {
    id: "honda-cb650r",
    brand: "Honda",
    model_name: "Honda CB650R",
    fuel_type: "gasolina_95",
    tank_capacity_l: 15.4,
    avg_consumption_l_100km: 4.9,
    category: "naked",
  },
  {
    id: "honda-forza-350",
    brand: "Honda",
    model_name: "Honda Forza 350",
    fuel_type: "gasolina_95",
    tank_capacity_l: 11.7,
    avg_consumption_l_100km: 3.4,
    category: "scooter",
  },
  {
    id: "honda-nc750x",
    brand: "Honda",
    model_name: "Honda NC750X",
    fuel_type: "gasolina_95",
    tank_capacity_l: 14.1,
    avg_consumption_l_100km: 3.5,
    category: "touring",
  },
  {
    id: "kawasaki-versys-650",
    brand: "Kawasaki",
    model_name: "Kawasaki Versys 650",
    fuel_type: "gasolina_95",
    tank_capacity_l: 21,
    avg_consumption_l_100km: 4.5,
    category: "touring",
  },
  {
    id: "kawasaki-z900",
    brand: "Kawasaki",
    model_name: "Kawasaki Z900",
    fuel_type: "gasolina_95",
    tank_capacity_l: 17,
    avg_consumption_l_100km: 5.7,
    category: "naked",
  },
  {
    id: "ktm-890-adventure",
    brand: "KTM",
    model_name: "KTM 890 Adventure",
    fuel_type: "gasolina_95",
    tank_capacity_l: 20,
    avg_consumption_l_100km: 4.5,
    category: "trail",
  },
  {
    id: "suzuki-gsx-8s",
    brand: "Suzuki",
    model_name: "Suzuki GSX-8S",
    fuel_type: "gasolina_95",
    tank_capacity_l: 14,
    avg_consumption_l_100km: 4.2,
    category: "naked",
  },
  {
    id: "suzuki-v-strom-650",
    brand: "Suzuki",
    model_name: "Suzuki V-Strom 650",
    fuel_type: "gasolina_95",
    tank_capacity_l: 20,
    avg_consumption_l_100km: 4.1,
    category: "trail",
  },
  {
    id: "triumph-tiger-900-gt",
    brand: "Triumph",
    model_name: "Triumph Tiger 900 GT",
    fuel_type: "gasolina_95",
    tank_capacity_l: 20,
    avg_consumption_l_100km: 5.2,
    category: "trail",
  },
  {
    id: "yamaha-mt-07",
    brand: "Yamaha",
    model_name: "Yamaha MT-07",
    fuel_type: "gasolina_95",
    tank_capacity_l: 14,
    avg_consumption_l_100km: 4.2,
    category: "naked",
  },
  {
    id: "yamaha-tenere-700",
    brand: "Yamaha",
    model_name: "Yamaha Ténéré 700",
    fuel_type: "gasolina_95",
    tank_capacity_l: 16,
    avg_consumption_l_100km: 4.3,
    category: "trail",
  },
  {
    id: "yamaha-tracer-9-gt",
    brand: "Yamaha",
    model_name: "Yamaha Tracer 9 GT",
    fuel_type: "gasolina_95",
    tank_capacity_l: 18,
    avg_consumption_l_100km: 5.0,
    category: "touring",
  },
  {
    id: "yamaha-xmax-300",
    brand: "Yamaha",
    model_name: "Yamaha XMAX 300",
    fuel_type: "gasolina_95",
    tank_capacity_l: 13.2,
    avg_consumption_l_100km: 3.0,
    category: "scooter",
  },
];

function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export const VEHICLE_CATALOG: readonly VehicleCatalogEntry[] = Object.freeze(
  RAW_CATALOG.map((entry) => Object.freeze(VehicleCatalogEntrySchema.parse(entry))).sort(
    (a, b) => {
      const brandCmp = a.brand.localeCompare(b.brand, "es", { sensitivity: "base" });
      if (brandCmp !== 0) {
        return brandCmp;
      }
      return a.model_name.localeCompare(b.model_name, "es", { sensitivity: "base" });
    },
  ),
);

export function searchVehicleCatalog(query: string): VehicleCatalogEntry[] {
  const normalized = normalizeSearchText(query);
  if (!normalized) {
    return [...VEHICLE_CATALOG];
  }
  return VEHICLE_CATALOG.filter(
    (entry) =>
      normalizeSearchText(entry.brand).includes(normalized) ||
      normalizeSearchText(entry.model_name).includes(normalized) ||
      normalizeSearchText(entry.category).includes(normalized),
  );
}

export function getCatalogEntryById(id: string): VehicleCatalogEntry | null {
  return VEHICLE_CATALOG.find((entry) => entry.id === id) ?? null;
}
