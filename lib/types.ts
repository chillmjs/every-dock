import type { Feature, MultiPolygon, Polygon } from 'geojson';

export type Region = 'N' | 'J' | 'H';

export interface LatLon {
  lat: number;
  lon: number;
}

export interface Station extends LatLon {
  id: string;
  name: string;
  key: string; // normalized name, used to match ride history
  r: Region;
  installed: boolean;
  renting: boolean;
  returning: boolean;
  bikes: number | null;
  ebikes: number | null;
  docks: number | null;
  hood: string; // area id
}

/** Compact station record served by /api/stations */
export type StationRow = [id: string, name: string, lat: number, lon: number, r: Region, installed: 0 | 1, returning: 0 | 1, bikes: number, ebikes: number, docks: number];

export interface StartPoint extends LatLon {
  label: string;
  sid?: string;
}

export interface Ride {
  id: string;
  t: number; // start time, ms
  min: number;
  p: number; // price in dollars
  eb: boolean;
  bike?: string;
  s: string; // start dock name
  e: string; // end dock name
}

export interface Step {
  t: string; // maneuver type
  m: string; // modifier
  n: string; // street name
  d: number; // metres until the next step
  ex?: number;
  b?: number;
  walk?: boolean;
  ferry?: boolean;
}

export interface Leg {
  dist: number;
  dur: number;
  steps: Step[];
  ferry?: boolean; // the router used a ferry on this leg
}

export interface PlanStop extends LatLon {
  id: string;
  name: string;
  key: string;
}

export interface Plan {
  created: number;
  start: StartPoint;
  loop: boolean;
  approx: boolean;
  area: string;
  stops: PlanStop[];
  legs: Leg[];
  geom: [number, number][] | null;
  done: string[];
  budgetSec?: number;
  finish?: Finish; // extra last leg: drop the bike near home or a subway
  endsNear?: { why: Finish['why']; note: string }; // the last stop already is by home / a train
  via?: Record<string, LatLon>; // reach this stop (id, or '__finish' / '__start') over this bridge instead of a ferry
}

export interface Finish extends LatLon {
  id: string;
  name: string;
  why: 'home' | 'subway';
  note: string; // e.g. "2 min walk to 181 St (1)"
}

export interface CampaignRide {
  ids: string[]; // dock ids in riding order; ride starts by undocking at ids[0]
  min: number; // estimated minutes incl. a minute per dock
  mi: number;
}
export interface Campaign {
  area: string;
  created: number;
  rides: CampaignRide[];
}

/** [name, routes, lat, lon] */
export type Subway = [string, string, number, number];

export interface VisitInfo {
  first: string;
  count: number;
  src: 'acct' | 'hand';
}
export type VisitedMap = Record<string, VisitInfo>;

export interface Area {
  id: string;
  name: string;
  boro: string;
  feature?: Feature<Polygon | MultiPolygon>;
  bbox?: [number, number, number, number];
}

export interface AreaProgress {
  area: Area;
  total: number;
  done: number;
  center: LatLon;
}

export interface Prefs {
  n: number;
  end: 'open' | 'loop' | 'home' | 'subway';
  home?: StartPoint;
  area: string;
  skipFull: boolean;
  minDocks: number; // open spots required at each stop when planning
  strategy?: 'sweep' | 'fastest';
  style?: 'cluster' | 'nearest'; // replaces strategy: cluster = most docks per minute (default)
  by?: 'stops' | 'time';
  minutes?: number;
  nj: boolean;
  ebike: boolean;
  rate: number;
}

export const DEFAULT_PREFS: Prefs = { n: 8, end: 'open', area: '', skipFull: true, minDocks: 2, nj: false, ebike: true, rate: 0.14 };
