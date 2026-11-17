import { sampleAtDistance } from './track.js';

function pointAt(samples, dist) {
  const s = sampleAtDistance(samples, dist);
  if (!s) return null;
  return {
    x: s.x, y: s.y, z: s.z, tx: s.tx, tz: s.tz,
    ground: s.ground,
    bridge: Boolean(s.bridge),
    mountain: Boolean(s.mountain),
  };
}

function localSamples(points) {
  let dist = 0;
  return points.map((p, i) => {
    if (i > 0) {
      const prev = points[i - 1];
      dist += Math.hypot(p.x - prev.x, p.z - prev.z);
    }
    return { ...p, dist };
  });
}

export function sliceForward(samples, from, to, closed = false) {
  if (!samples?.length) return [];
  const total = samples[samples.length - 1].dist;
  const start = Math.max(0, Math.min(total, from));
  const end = Math.max(0, Math.min(total, to));
  const points = [];
  const startPoint = pointAt(samples, start);
  if (!startPoint) return [];
  points.push(startPoint);

  const ranges = [];
  if (!closed || end >= start) {
    ranges.push([start, end]);
  } else {
    ranges.push([start, total]);
    ranges.push([0, end]);
  }
  for (const [a, b] of ranges) {
    for (const s of samples) {
      if (s.dist > a + 0.001 && s.dist < b - 0.001) {
        points.push({ x: s.x, y: s.y, z: s.z, tx: s.tx, tz: s.tz, ground: s.ground, bridge: Boolean(s.bridge), mountain: Boolean(s.mountain) });
      }
    }
    const p = pointAt(samples, b);
    if (p && Math.hypot(p.x - points[points.length - 1].x, p.z - points[points.length - 1].z) > 0.001) points.push(p);
  }
  return localSamples(points);
}

function reverseSamples(samples) {
  const out = samples.slice().reverse().map((p) => ({ ...p, tx: -p.tx, tz: -p.tz }));
  return localSamples(out);
}

function reverseEdge(edge) {
  return {
    id: `${edge.id}:r`,
    twinId: edge.id,
    railwayId: edge.railwayId,
    railwayName: edge.railwayName,
    from: edge.to,
    to: edge.from,
    distance: edge.distance,
    bridgeLength: edge.bridgeLength,
    mountainLength: edge.mountainLength,
    speedFactor: edge.speedFactor,
    samples: reverseSamples(edge.samples),
    reverse: true,
  };
}

function addEdge(adjacency, edge) {
  if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
  adjacency.get(edge.from).push(edge);
}

export function buildRailGraph(railways) {
  const adjacency = new Map();
  const edges = [];
  for (const railway of railways || []) {
    const plan = railway.plan;
    if (!plan?.samples?.length) continue;
    const stops = (plan.servedStations || [])
      .map((s) => ({ ...s }))
      .filter((s) => Number.isFinite(s.dist))
      .sort((a, b) => a.dist - b.dist);
    if (stops.length < 2) continue;
    const pairCount = plan.closed ? stops.length : stops.length - 1;
    for (let i = 0; i < pairCount; i++) {
      const a = stops[i];
      const b = stops[(i + 1) % stops.length];
      if (!a || !b || a.stationId === b.stationId) continue;
      const from = a.dist;
      const to = b.dist;
      const samples = sliceForward(plan.samples, from, to, plan.closed);
      if (!samples.length) continue;
      let bridgeLength = 0;
      let mountainLength = 0;
      for (let k = 1; k < samples.length; k++) {
        const d = samples[k].dist - samples[k - 1].dist;
        if (samples[k].bridge) bridgeLength += d;
        if (samples[k].mountain) mountainLength += d;
      }
      const distance = samples[samples.length - 1].dist;
      if (distance < 0.5) continue;
      const forward = {
        id: `${railway.id}:${i}:${a.stationId}:${b.stationId}`,
        railwayId: railway.id,
        railwayName: railway.name,
        from: a.stationId,
        to: b.stationId,
        distance,
        bridgeLength,
        mountainLength,
        speedFactor: railway.speedFactor || plan.speedFactor || 0.9,
        samples,
        reverse: false,
      };
      const backward = reverseEdge(forward);
      forward.twinId = backward.id;
      edges.push(forward, backward);
      addEdge(adjacency, forward);
      addEdge(adjacency, backward);
    }
  }
  return { adjacency, edges };
}

function dijkstra(adjacency, start, end, blockedIds = new Set()) {
  const distances = new Map();
  const previous = new Map();
  const visited = new Set();
  const queue = [{ id: start, d: 0 }];
  distances.set(start, 0);
  while (queue.length) {
    queue.sort((a, b) => b.d - a.d);
    const current = queue.pop();
    if (!current || visited.has(current.id)) continue;
    visited.add(current.id);
    if (current.id === end) break;
    for (const edge of adjacency.get(current.id) || []) {
      if (blockedIds.has(edge.id) || blockedIds.has(edge.twinId)) continue;
      const nextD = current.d + edge.distance;
      if (nextD < (distances.get(edge.to) ?? Infinity)) {
        distances.set(edge.to, nextD);
        previous.set(edge.to, edge);
        queue.push({ id: edge.to, d: nextD });
      }
    }
  }
  if (!distances.has(end)) return null;
  const path = [];
  let node = end;
  while (node !== start) {
    const edge = previous.get(node);
    if (!edge) return null;
    path.push(edge);
    node = edge.from;
  }
  path.reverse();
  return { edges: path, distance: distances.get(end) };
}

export function findShortestRoute(adjacency, startStationId, endStationId) {
  const result = dijkstra(adjacency, startStationId, endStationId);
  if (!result) return null;
  const stations = [startStationId];
  for (const edge of result.edges) stations.push(edge.to);
  return { ...result, stations, closed: false };
}

export function findShortestCycle(adjacency, startStationId) {
  const outgoing = (adjacency.get(startStationId) || []).slice();
  let best = null;
  for (const first of outgoing) {
    const blocked = new Set([first.id, first.twinId]);
    const back = dijkstra(adjacency, first.to, startStationId, blocked);
    if (!back) continue;
    const total = first.distance + back.distance;
    if (!best || total < best.distance) {
      best = { edges: [first, ...back.edges], distance: total };
    }
  }
  if (!best) return null;
  const stations = [startStationId];
  for (const edge of best.edges) {
    if (edge.to !== startStationId) stations.push(edge.to);
  }
  return { ...best, stations, closed: true };
}

export function composeServicePlan(pathEdges, getStation) {
  if (!pathEdges?.length) return null;
  const samples = [];
  let cumulative = 0;
  const stops = [];
  const startStation = getStation(pathEdges[0].from);
  if (!startStation) return null;
  stops.push({ stationId: startStation.id, dist: 0, x: startStation.x, z: startStation.z, offset: 0 });
  let bridgeLength = 0;
  let mountainLength = 0;
  let weightedSpeed = 0;
  const railwayIds = [];
  for (const edge of pathEdges) {
    const local = edge.samples || [];
    for (let i = 0; i < local.length; i++) {
      if (samples.length && i === 0) continue;
      const s = local[i];
      samples.push({ ...s, dist: cumulative + s.dist });
    }
    cumulative += local.length ? local[local.length - 1].dist : edge.distance;
    bridgeLength += edge.bridgeLength || 0;
    mountainLength += edge.mountainLength || 0;
    weightedSpeed += (edge.speedFactor || 0.9) * edge.distance;
    if (!railwayIds.includes(edge.railwayId)) railwayIds.push(edge.railwayId);
    const station = getStation(edge.to);
    if (station) stops.push({ stationId: station.id, dist: cumulative, x: station.x, z: station.z, offset: 0 });
  }
  const closed = Boolean(pathEdges.length && pathEdges[pathEdges.length - 1].to === pathEdges[0].from);
  if (closed && stops.length > 1) stops.pop();
  // Remove any duplicate station IDs that a route may encounter twice.
  const seen = new Set();
  const uniqueStops = [];
  for (const stop of stops) {
    if (seen.has(stop.stationId)) continue;
    seen.add(stop.stationId);
    uniqueStops.push(stop);
  }
  uniqueStops.sort((a, b) => a.dist - b.dist);
  const length = cumulative;
  const anchors = uniqueStops.map((s) => ({
    x: s.x, z: s.z, stationId: s.stationId,
  }));
  return {
    samples,
    anchors,
    length,
    closed,
    bridgeLength,
    mountainLength,
    speedFactor: cumulative > 0 ? weightedSpeed / cumulative : 0.9,
    servedStations: uniqueStops,
    railwayIds,
    cost: 0,
  };
}

export function routeStations(edges, getStation) {
  if (!edges?.length) return [];
  const list = [];
  list.push(getStation(edges[0].from));
  for (const edge of edges) list.push(getStation(edge.to));
  return list.filter(Boolean);
}
