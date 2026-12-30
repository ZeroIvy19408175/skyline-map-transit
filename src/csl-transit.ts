import type { CityData, CSeg, Vec3 } from './parse';
import { LEG, legContext, rebuildLeg } from './cmm';

type RailCity = Pick<CityData, 'nodes' | 'segs' | 'segTypes' | 'transports'>;
const railKind = (type: string) => /Metro|Subway/i.test(type) ? 'METRO' : /Train/i.test(type) ? 'TRAIN' : /Tram/i.test(type) ? 'TRAM' : /Monorail/i.test(type) ? 'MONORAIL' : null;
const near = (p: Vec3, s: CSeg) => s.pts.slice(1).some((b, i) => {
  const a = s.pts[i], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2)) : 0;
  return Math.hypot(a.x + t * dx - p.x, a.z + t * dz - p.z) <= LEG.snap;
});

/** A route is ordered, but the same segment can occur twice for consecutive lane positions. */
function connected(path: CSeg[]) {
  const unique = path.filter((s, i) => i === 0 || s !== path[i - 1]);
  if (!unique.length) return false;
  let ends = new Set([unique[0].sn, unique[0].en]);
  for (const s of unique.slice(1)) {
    const next = new Set<number>();
    if (ends.has(s.sn)) next.add(s.en);
    if (ends.has(s.en)) next.add(s.sn);
    if (!next.size) return false;
    ends = next;
  }
  return true;
}

/** CSLMapView can export a failed path search's input positions and unused slots.
 * Validate only rail hops; road-based lines have more varied lane/network kinds.
 * Do not turn an unavailable path into a physical segment or a routable straight line. */
export function repairCslRailPaths(city: RailCity) {
  const track = new Map(city.segs.filter(s => !s.path).map(s => [s.id, s]));
  const legs = new Map(city.segs.filter(s => s.path).map(s => [s.sn + ',' + s.en, s]));
  const contexts = new Map<string, ReturnType<typeof legContext>>();
  const done = new Set<number>();
  for (const line of city.transports) {
    const kind = railKind(line.type);
    if (!kind) continue;
    for (let i = 0; i < line.stops.length; i++) {
      const s = legs.get(line.stops[i] + ',' + line.stops[(i + 1) % line.stops.length]);
      if (!s || done.has(s.id)) continue;
      done.add(s.id);
      const a = city.nodes.get(s.sn), b = city.nodes.get(s.en);
      const ids = s.path!;
      if (!ids.length) continue;
      // A missing lane catalogue entry alone does not prove a valid custom track is bad.
      const compatible = (seg: CSeg) => {
        const type = city.segTypes.get(seg.name);
        return !type?.lanes.length || type.lanes.some(l => l.vType.split(',').some(v => v.trim().toUpperCase() === kind));
      };
      const existing = ids.map(id => id === 0 ? undefined : track.get(id));
      const known = existing.filter((q): q is CSeg => !!q && compatible(q));
      if (known.length && known.length === ids.length && connected(known) &&
          (!a || near(a, known[0])) && (!b || near(b, known[known.length - 1]))) continue;
      if (!contexts.has(kind)) {
        const graph = legContext(city, new Set(), kind);
        if (graph) {
          graph.segs = graph.segs.filter(q => graph.ways.get(q.id) === 3);
          for (const [node, adj] of graph.adj) graph.adj.set(node, adj.filter(q => graph.ways.get(q.id) === 3));
          for (const [id, ways] of graph.ways) if (ways !== 3) graph.ways.delete(id);
        }
        contexts.set(kind, graph);
      }
      const ctx = contexts.get(kind);
      // The origin and destination positions in a failed search usually survive. Prefer those anchors
      // to picking the nearest of several parallel tracks. CSLMapView omits the segment Invert flag,
      // so only use confirmed bidirectional track in the fallback graph rather than invent its direction.
      const anchors = (p: Vec3, choices: (CSeg | undefined)[]) => {
        const matches = [...new Set(choices.filter((q): q is CSeg => !!q && compatible(q) && near(p, q)))];
        return matches.length === 1 ? matches[0] : undefined;
      };
      // On the failed-search buffer shape, positions 0 and 1 are the requested start/end;
      // remaining slots aren't evidence of which tracks were used.
      const request = ids.length === 20 && ids.slice(12).every(id => id === 0);
      const from = a && anchors(a, [existing[0]]);
      const to = b && anchors(b, [request ? existing[1] : existing[existing.length - 1]]);
      const rebuilt = a && b && ctx && from && to &&
        rebuildLeg(city, new Set(), kind, a, b, ctx, [from, to]);
      const path = rebuilt ? rebuilt.path : null;
      if (path && path.every(id => ctx!.ways.get(id) === 3)) {
        s.path = path;
        s.pathRepair = 'estimated';
      } else {
        s.path = [];
        s.pathRepair = 'unavailable';
      }
    }
  }
}
