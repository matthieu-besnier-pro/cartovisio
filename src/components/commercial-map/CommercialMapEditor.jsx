import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useToast } from '@/components/ui/use-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  MapPin, Pencil, Table2, Download, Settings2, Save, Share2, Eye,
  Plus, Minus, Search, X, ChevronLeft, Undo2, Redo2, Link2, Timer, Car, Bike, Footprints, Loader2, Eraser,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { base44 } from '@/api/base44Client';
import {
  PALETTE, TILES, fetchDeptGeo, fetchDeptBoundary, fetchCantons, ensureOverlayColors, syncCV,
  processExcelFile, processHtmlFile, processJsonFile, processKmlFile, processKmzFile, processGpxFile,
  serializeOverlays, serializeMapView, serializeMarkers, parseOverlays, parseMapView, parseDepartments, parseMarkers, resolveMarkerStyle, buildFilialeIconMap, storeLargeField, readFieldContent,
} from '@/lib/commercialMapUtils';
import LegendSidebar from './LegendSidebar';
import ImportPanel from './ImportPanel';
import DataTableDrawer from './DataTableDrawer';
import SettingsDrawer from './SettingsDrawer';
import ExportModal from './ExportModal';
import LayerPanel from './LayerPanel';
import ChatbotPanel from './ChatbotPanel';

const DEFAULT_STYLE = { fillOpacity: 0.65, dimOpacity: 0.06, borderWeight: 0.6, borderColor: '#ffffff', borderOpacity: 0.85, bordersOn: true };

// Route a file to the right parser based on its extension.
async function parseImportFile(file, codeType, onLog) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (['html', 'htm', 'xhtml'].includes(ext)) return processHtmlFile(file, onLog);
  if (['xlsx', 'xls', 'csv', 'tsv'].includes(ext)) {
    let f = file;
    if (ext === 'csv' || ext === 'tsv') {
      const txt = await file.text();
      const semi = (txt.match(/;/g) || []).length;
      const comma = (txt.match(/,/g) || []).length;
      if (semi > comma) f = new File([txt.replace(/;/g, ',')], file.name, { type: 'text/csv' });
    }
    return processExcelFile(f, codeType, onLog);
  }
  if (['json', 'geojson'].includes(ext)) return processJsonFile(file, onLog);
  if (ext === 'kml') return processKmlFile(file, onLog);
  if (ext === 'kmz') return processKmzFile(file, onLog);
  if (ext === 'gpx') return processGpxFile(file, onLog);
  throw new Error('Format non supporté : .' + ext);
}

export default function CommercialMapEditor({ record, readOnly = false, serializeOnly = false, onSave }) {
  const { toast } = useToast();
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayerRef = useRef(null);
  const geoDataRef = useRef({});
  const deptLoadedRef = useRef(new Set());
  const deptGeoDataRef = useRef({});
  const deptGeoLoadedRef = useRef(new Set());
  const cantonGeoDataRef = useRef({});
  const cantonGeoLoadedRef = useRef(new Set());
  const cantonLayerRef = useRef(null);
  const ancCantonLayerRef = useRef(null);
  const allLRef = useRef({});
  const deptLayerRef = useRef(null);
  const markersLayerRef = useRef(null);
  const markersRef = useRef([]);

  // Refs for layer click handlers (avoid stale closures)
  const editModeRef = useRef(false);
  const editVendorRef = useRef('');
  const editActionRef = useRef('add');
  const overlaysRef = useRef([]);
  const styleRef = useRef(DEFAULT_STYLE);
  const activeVRef = useRef(null);
  const readOnlyRef = useRef(readOnly);

  const [overlays, setOverlaysRaw] = useState([]);
  const historyRef = useRef([]);
  const futureRef = useRef([]);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  // History-aware setter: snapshots current overlays before each user edit.
  const setOverlaysHist = useCallback((updater) => {
    const prev = overlaysRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    historyRef.current.push(prev);
    if (historyRef.current.length > 60) historyRef.current.shift();
    futureRef.current = [];
    overlaysRef.current = next;
    setCanUndo(historyRef.current.length > 0);
    setCanRedo(false);
    setOverlaysRaw(next);
  }, []);
  const [activeV, setActiveV] = useState(null);
  const [editMode, setEditMode] = useState(false);
  const [editVendor, setEditVendor] = useState('');
  const [editAction, setEditAction] = useState('add');
  const [newVendorName, setNewVendorName] = useState('');
  const [style, setStyle] = useState(DEFAULT_STYLE);
  const [tile, setTile] = useState('esri-street');
  const [tableOpen, setTableOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [importLog, setImportLog] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sidebarTab, setSidebarTab] = useState('legend');
  const [layers, setLayers] = useState({ cantons: false, ancCantons: false, departements: false, contours: true, poleAgri: false });
  const [markers, setMarkers] = useState([]);
  const [globalPoints, setGlobalPoints] = useState([]);
  const globalPointsRef = useRef([]);
  const filialeIconsRef = useRef(new Map());
  // Isochrones (travel-time areas) — multiple start points supported
  const [isoActive, setIsoActive] = useState(false);
  const [isoProfile, setIsoProfile] = useState('driving-car');
  const [isoRanges, setIsoRanges] = useState([10, 20, 30]);
  const [isoBusy, setIsoBusy] = useState(false);
  const [isoPoints, setIsoPoints] = useState([]);   // [{ id, lat, lng, label }]
  const [isoAddr, setIsoAddr] = useState('');
  const [isoSuggests, setIsoSuggests] = useState([]);
  const [renamingId, setRenamingId] = useState(null);
  const [renameVal, setRenameVal] = useState('');
  const [mapReady, setMapReady] = useState(false);
  const isoActiveRef = useRef(false);
  const isoProfileRef = useRef('driving-car');
  const isoRangesRef = useRef([10, 20, 30]);
  const isoGroupsRef = useRef({});                  // id -> L.layerGroup
  const isoSeqRef = useRef(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const newVendorNameRef = useRef('');

  // Keep refs in sync
  useEffect(() => { editModeRef.current = editMode; }, [editMode]);
  useEffect(() => { editVendorRef.current = editVendor; }, [editVendor]);
  useEffect(() => { editActionRef.current = editAction; }, [editAction]);
  useEffect(() => { overlaysRef.current = overlays; }, [overlays]);
  useEffect(() => { styleRef.current = style; }, [style]);
  useEffect(() => { activeVRef.current = activeV; }, [activeV]);
  useEffect(() => { readOnlyRef.current = readOnly; }, [readOnly]);
  useEffect(() => { newVendorNameRef.current = newVendorName; }, [newVendorName]);
  useEffect(() => { markersRef.current = markers; }, [markers]);
  useEffect(() => { globalPointsRef.current = globalPoints; }, [globalPoints]);
  useEffect(() => { isoActiveRef.current = isoActive; }, [isoActive]);
  useEffect(() => { isoProfileRef.current = isoProfile; }, [isoProfile]);
  useEffect(() => { isoRangesRef.current = isoRanges; }, [isoRanges]);

  const ISO_COLORS = ['#22c55e', '#eab308', '#f97316', '#ef4444', '#a855f7'];

  const clearIsochrones = useCallback(() => {
    Object.values(isoGroupsRef.current).forEach(e => { try { e.group.remove(); } catch { /* noop */ } });
    isoGroupsRef.current = {};
    setIsoPoints([]);
  }, []);

  const removeIsoPoint = useCallback((id) => {
    const e = isoGroupsRef.current[id];
    if (e) { try { e.group.remove(); } catch { /* noop */ } delete isoGroupsRef.current[id]; }
    setIsoPoints(prev => prev.filter(p => p.id !== id));
  }, []);

  // Draw one isochrone (from an already-computed GeoJSON) onto the map.
  const drawIso = useCallback((pt) => {
    const L = window.L; const map = mapRef.current;
    if (!map || !L || !pt?.geojson?.features?.length) return null;
    const group = L.layerGroup().addTo(map);
    const feats = [...pt.geojson.features].sort((a, b) => (b.properties?.value || 0) - (a.properties?.value || 0));
    const asc = [...new Set(feats.map(f => f.properties?.value || 0))].sort((a, b) => a - b);
    feats.forEach((f) => {
      const val = f.properties?.value || 0;
      const idx = asc.indexOf(val);
      const color = ISO_COLORS[idx % ISO_COLORS.length];
      L.geoJSON(f, { style: { color, weight: 1.5, fillColor: color, fillOpacity: 0.18, fillRule: 'nonzero' } })
        .bindTooltip(`${f.properties?.approx ? '≈ ' : ''}${Math.round(val / 60)} min`, { sticky: true })
        .addTo(group);
    });
    const marker = L.circleMarker([pt.lat, pt.lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#0f172a', fillOpacity: 1 })
      .bindTooltip(pt.label || 'Départ');
    marker.addTo(group);
    isoGroupsRef.current[pt.id] = { group, marker };
    return group;
  }, []);

  // Rename a saved isochrone start point (updates the map tooltip too).
  const renameIsoPoint = useCallback((id, label) => {
    const e = isoGroupsRef.current[id];
    if (e?.marker) { try { e.marker.setTooltipContent(label || 'Départ'); } catch { /* noop */ } }
    setIsoPoints(prev => prev.map(p => p.id === id ? { ...p, label } : p));
  }, []);

  // Compute an isochrone for one start point and add it (keeping existing ones).
  const runIsochrone = useCallback(async (lat, lng, label) => {
    const L = window.L; const map = mapRef.current;
    if (!map || !L) return;
    const id = 'iso_' + (++isoSeqRef.current);
    const name = label || `Point ${isoSeqRef.current}`;
    const profile = isoProfileRef.current;
    const minutes = [...isoRangesRef.current].sort((a, b) => a - b);
    setIsoBusy(true);
    try {
      const res = await base44.functions.invoke('isochrone', { lat, lng, profile, minutes });
      const gj = res?.data?.geojson || res?.geojson;
      if (!gj || !gj.features?.length) throw new Error(res?.data?.error || res?.error || 'Aucune zone renvoyée');
      const pt = { id, lat, lng, label: name, profile, minutes, geojson: gj };
      const group = drawIso(pt);
      setIsoPoints(prev => [...prev, pt]);
      try { if (group) map.fitBounds(group.getBounds(), { padding: [24, 24] }); } catch { /* noop */ }
    } catch (e) {
      const msg = e?.response?.data?.error || e?.data?.error || e?.message || 'Échec du calcul';
      toast({ title: 'Isochrone', description: msg, variant: 'destructive' });
    } finally {
      setIsoBusy(false);
    }
  }, [toast, drawIso]);

  // Address search via the French national address base (BAN) — free, no key, CORS-ok.
  const geocodeAddr = useCallback(async (q) => {
    const query = (q || '').trim();
    if (query.length < 3) { setIsoSuggests([]); return; }
    try {
      const r = await fetch(`https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(query)}&limit=5&autocomplete=1`);
      const d = await r.json();
      setIsoSuggests((d.features || []).map(f => ({
        label: f.properties?.label || '', lat: f.geometry?.coordinates?.[1], lng: f.geometry?.coordinates?.[0],
      })).filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng)));
    } catch { setIsoSuggests([]); }
  }, []);

  const pickSuggestion = (s) => {
    setIsoAddr(''); setIsoSuggests([]);
    runIsochrone(s.lat, s.lng, s.label);
  };

  const getLayerStyle = useCallback((vendeur, overlayOpacity, state = 'normal') => {
    const s = styleRef.current;
    const { vColors } = syncCV(overlaysRef.current);
    const c = vColors[vendeur] || '#888';
    const fo = overlayOpacity ?? s.fillOpacity;
    const stroke = s.bordersOn ? s.borderColor : c;
    const w = s.bordersOn ? s.borderWeight : 0;
    const op = s.bordersOn ? s.borderOpacity : 0;
    if (state === 'hover') return { fillColor: c, fillOpacity: Math.min(fo + 0.15, 1), color: stroke, weight: s.bordersOn ? w * 2 : 0, opacity: op };
    if (state === 'dim') return { fillColor: c, fillOpacity: s.dimOpacity, color: '#666', weight: 0.1, opacity: 0.4 };
    return { fillColor: c, fillOpacity: fo, color: stroke, weight: w, opacity: op };
  }, []);

  // Render all layers from overlays
  const renderAll = useCallback(() => {
    const L = window.L;
    const map = mapRef.current;
    if (!map || !L) return 0;
    // Clear existing
    Object.values(allLRef.current).forEach(({ layer }) => { try { map.removeLayer(layer); } catch (e) {} });
    allLRef.current = {};

    let n = 0;
    const ovs = overlaysRef.current;
    ovs.forEach(o => {
      if (!o.visible) return;
      ensureOverlayColors(o);
      Object.entries(o.cV || {}).forEach(([code, vendeur]) => {
        const f = geoDataRef.current[code];
        if (!f) return;
        const layer = L.geoJSON(f, { style: () => getLayerStyle(vendeur, o.opacity) });
        const nom = f.properties?.nom || code;
        layer.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          if (editModeRef.current) {
            handleEditClick(code, nom, vendeur);
          } else {
            map.closePopup();
            const actions = readOnlyRef.current
              ? `<div class="text-[11px] text-slate-500 mt-1">INSEE: ${code}</div>`
              : `<div class="popup-actions" style="display:flex;gap:4px;margin-top:6px">
                   <button class="popup-btn popup-btn-move" data-action="reassign" data-code="${code}" data-nom="${escapeAttr(nom)}" style="flex:1;padding:5px 8px;border:none;border-radius:7px;cursor:pointer;font-size:11px;font-weight:600;background:rgba(139,92,246,.12);color:#a78bfa">↔ Réassigner</button>
                   <button class="popup-btn popup-btn-del" data-action="remove" data-code="${code}" data-nom="${escapeAttr(nom)}" data-vendeur="${escapeAttr(vendeur)}" style="flex:1;padding:5px 8px;border:none;border-radius:7px;cursor:pointer;font-size:11px;font-weight:600;background:rgba(239,68,68,.1);color:#f87171">🗑 Retirer</button>
                 </div>`;
            L.popup({ className: 'cmap-popup' }).setLatLng(layer.getBounds().getCenter()).setContent(
              `<div style="font-family:Inter,system-ui,sans-serif;min-width:160px">
                 <div style="font-weight:700;font-size:13px;color:#0f172a">${escapeHtml(nom)}</div>
                 <div style="display:flex;align-items:center;gap:6px;margin-top:4px"><span style="width:10px;height:10px;border-radius:50%;background:${syncCV(overlaysRef.current).vColors[vendeur] || '#888'}"></span><span style="font-weight:600;font-size:12px;color:#334155">${escapeHtml(vendeur)}</span></div>
                 ${actions}
               </div>`
            ).openOn(map);
          }
        });
        layer.on('mouseover', () => { if (!activeVRef.current || activeVRef.current === vendeur) layer.setStyle(getLayerStyle(vendeur, o.opacity, 'hover')); });
        layer.on('mouseout', () => {
          if (activeVRef.current && activeVRef.current !== vendeur) layer.setStyle(getLayerStyle(vendeur, o.opacity, 'dim'));
          else layer.setStyle(getLayerStyle(vendeur, o.opacity));
        });
        layer.addTo(map);
        allLRef.current[code] = { layer, vendeur };
        n++;
      });
    });
    // Apply activeV dimming
    if (activeVRef.current) applyActiveV(activeVRef.current);
    return n;
  }, [getLayerStyle]);

  const undo = useCallback(() => {
    if (!historyRef.current.length) return;
    const past = historyRef.current.pop();
    futureRef.current.push(overlaysRef.current);
    overlaysRef.current = past;
    setCanUndo(historyRef.current.length > 0);
    setCanRedo(true);
    setOverlaysRaw(past);
    setTimeout(renderAll, 0);
  }, [renderAll]);

  const redo = useCallback(() => {
    if (!futureRef.current.length) return;
    const next = futureRef.current.pop();
    historyRef.current.push(overlaysRef.current);
    overlaysRef.current = next;
    setCanUndo(true);
    setCanRedo(futureRef.current.length > 0);
    setOverlaysRaw(next);
    setTimeout(renderAll, 0);
  }, [renderAll]);

  useEffect(() => {
    const onKey = (e) => {
      if (readOnlyRef.current) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (e.key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (e.key === 'y' || (e.key === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  const applyActiveV = useCallback((name) => {
    Object.entries(allLRef.current).forEach(([code, { layer, vendeur }]) => {
      const o = overlaysRef.current.find(o => o.visible && o.cV?.[code]);
      if (!o) return;
      if (vendeur === name) layer.setStyle(getLayerStyle(vendeur, o.opacity));
      else layer.setStyle(getLayerStyle(vendeur, o.opacity, 'dim'));
    });
  }, [getLayerStyle]);

  const renderMarkers = useCallback(() => {
    const L = window.L;
    const map = mapRef.current;
    if (!map || !L) return;
    if (!markersLayerRef.current) markersLayerRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current.clearLayers();
    if (!layers.poleAgri) return;
    [...markersRef.current, ...globalPointsRef.current].forEach(mk => {
      const fs = resolveMarkerStyle(mk.category || mk.name, filialeIconsRef.current);
      const c = fs.color;
      const inner = fs.logoUrl
        ? `<img src="${escapeHtml(fs.logoUrl)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%" />`
        : fs.emoji;
      const bg = fs.logoUrl ? '#fff' : fs.gradient;
      const icon = L.divIcon({
        className: 'pa-marker',
        html: `<div style="display:flex;flex-direction:column;align-items:center"><div style="width:28px;height:28px;border-radius:50%;background:${bg};border:2.5px solid #fff;box-shadow:0 3px 8px rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font-size:14px;line-height:1;overflow:hidden">${inner}</div><div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:7px solid ${c}"></div></div>`,
        iconSize: [28, 35],
        iconAnchor: [14, 35],
        popupAnchor: [0, -33],
      });
      const marker = L.marker([mk.lat, mk.lng], { icon });
      const sub = mk.category
        ? `<div style="display:flex;align-items:center;gap:6px;margin-top:4px"><span style="width:10px;height:10px;border-radius:50%;background:${c}"></span><span style="font-weight:600;font-size:11px;color:${c}">${escapeHtml(mk.category)}</span></div>`
        : `<div style="display:flex;align-items:center;gap:6px;margin-top:4px"><span style="font-size:12px">${fs.emoji}</span><span style="font-weight:600;font-size:11px;color:#16a34a;text-transform:uppercase;letter-spacing:.5px">Pôle Agri</span></div>`;
      marker.bindPopup(`<div style="font-family:Inter,system-ui,sans-serif;min-width:140px"><div style="font-weight:700;font-size:13px;color:#0f172a">${escapeHtml(mk.name || 'Pôle Agri')}</div>${sub}</div>`, { className: 'cmap-popup' });
      markersLayerRef.current.addLayer(marker);
    });
  }, [layers.poleAgri]);

  const handleEditClick = useCallback((code, nom, currentVendeur) => {
    const action = editActionRef.current;
    if (action === 'remove') {
      setOverlaysHist(prev => {
        const next = prev.map(o => { const cV = { ...o.cV }; delete cV[code]; return { ...o, cV }; });
        overlaysRef.current = next;
        setTimeout(renderAll, 0);
        return next;
      });
      toast({ title: `"${nom}" retirée` });
    } else {
      const sel = editVendorRef.current;
      let vendeur = sel === '__new__' ? newVendorNameRef.current.trim() : sel;
      if (!vendeur) { toast({ title: 'Choisissez un commercial', variant: 'destructive' }); return; }
      if (currentVendeur === vendeur) { toast({ title: `Déjà assignée à ${vendeur}` }); return; }
      setOverlaysHist(prev => {
        let next = [...prev];
        if (!next.length) next.push({ id: Date.now(), name: 'Secteurs', cV: {}, vColors: {}, opacity: styleRef.current.fillOpacity, visible: true });
        next = next.map((o, i) => {
          if (i !== next.length - 1) { const cV = { ...o.cV }; delete cV[code]; return { ...o, cV }; }
          const cV = { ...o.cV, [code]: vendeur };
          return { ...o, cV };
        });
        ensureOverlayColors(next[next.length - 1]);
        overlaysRef.current = next;
        setTimeout(renderAll, 0);
        return next;
      });
      toast({ title: currentVendeur ? `"${nom}" : ${currentVendeur} → ${vendeur}` : `"${nom}" → ${vendeur}` });
    }
  }, [renderAll, toast]);

  // Popup action delegation
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const onContainerClick = (ev) => {
      const btn = ev.target.closest?.('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const code = btn.dataset.code;
      const nom = btn.dataset.nom;
      map.closePopup();
      if (action === 'remove') {
        setOverlaysHist(prev => {
          const next = prev.map(o => { const cV = { ...o.cV }; delete cV[code]; return { ...o, cV }; });
          overlaysRef.current = next;
          setTimeout(renderAll, 0);
          return next;
        });
        toast({ title: `"${nom}" retirée` });
      } else if (action === 'reassign') {
        setEditMode(true);
        setEditAction('add');
        toast({ title: 'Mode édition activé — choisissez un commercial puis cliquez' });
      }
    };
    map.getContainer().addEventListener('click', onContainerClick);
    return () => map.getContainer().removeEventListener('click', onContainerClick);
  }, [renderAll, toast]);

  // Blank-map click in edit mode → find commune by point-in-polygon
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const onClick = (e) => {
      if (!editModeRef.current) return;
      const { lat, lng } = e.latlng;
      let found = null;
      for (const [code, f] of Object.entries(geoDataRef.current)) {
        if (ptInFeature(lat, lng, f)) { found = code; break; }
      }
      if (!found) { toast({ title: 'Commune non trouvée (dépt non chargé)', variant: 'destructive' }); return; }
      const nom = geoDataRef.current[found].properties?.nom || found;
      const currentV = syncCV(overlaysRef.current).cV[found] || null;
      handleEditClick(found, nom, currentV);
    };
    map.on('click', onClick);
    return () => map.off('click', onClick);
  }, [handleEditClick, toast]);

  // Isochrone tool: click the map to add a start point (depends on mapReady so
  // the handler attaches AFTER the map instance exists).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const onClick = (e) => {
      if (!isoActiveRef.current) return;
      runIsochrone(e.latlng.lat, e.latlng.lng, 'Point cliqué');
    };
    map.on('click', onClick);
    return () => map.off('click', onClick);
  }, [runIsochrone, mapReady]);

  // Debounced address search while the isochrone panel is open
  useEffect(() => {
    if (!isoActive) return;
    const t = setTimeout(() => geocodeAddr(isoAddr), 300);
    return () => clearTimeout(t);
  }, [isoAddr, isoActive, geocodeAddr]);

  // Init map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const L = window.L;
    if (!L) return;
    const mv = parseMapView(record?.mapView);
    const map = L.map(containerRef.current, {
      center: mv ? [mv.lat, mv.lng] : [46.8, -0.5],
      zoom: mv?.zoom || 8,
      zoomControl: false,
    });
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    mapRef.current = map;
    setMapReady(true);
    map.createPane('deptPane');
    map.getPane('deptPane').style.zIndex = 440;
    map.getPane('deptPane').style.pointerEvents = 'none';
    deptLayerRef.current = L.layerGroup([], { pane: 'deptPane' }).addTo(map);
    map.createPane('cantonPane');
    map.getPane('cantonPane').style.zIndex = 430;
    map.getPane('cantonPane').style.pointerEvents = 'none';
    cantonLayerRef.current = L.layerGroup([], { pane: 'cantonPane' }).addTo(map);
    ancCantonLayerRef.current = L.layerGroup([], { pane: 'cantonPane' }).addTo(map);

    const t = TILES[tile] || TILES['esri-street'];
    tileLayerRef.current = L.tileLayer(t.url, t.opts).addTo(map);

    // Load initial overlays + departments
    const init = async () => {
      const ovs = parseOverlays(await readFieldContent(record?.overlays));
      ovs.forEach(o => ensureOverlayColors(o));
      overlaysRef.current = ovs;
      setOverlaysRaw(ovs);
      const mks = parseMarkers(await readFieldContent(record?.markers));
      markersRef.current = mks;
      setMarkers(mks);
      // Restore saved isochrones (drawn from stored GeoJSON, no recompute)
      try {
        const isoRaw = await readFieldContent(record?.isochrones);
        const isos = isoRaw ? JSON.parse(isoRaw) : [];
        if (Array.isArray(isos) && isos.length) {
          isos.forEach(pt => drawIso(pt));
          const maxSeq = isos.reduce((m, p) => Math.max(m, parseInt(String(p.id).replace(/\D/g, ''), 10) || 0), 0);
          isoSeqRef.current = Math.max(isoSeqRef.current, maxSeq);
          setIsoPoints(isos);
        }
      } catch { /* ignore malformed isochrones */ }
      const depts = parseDepartments(record?.departments);
      if (depts.length) {
        setLoading(true);
        // Fetch all departments' commune geometry in parallel (was sequential,
        // which made large multi-department maps take tens of seconds to load).
        await Promise.all(depts.map(d => fetchDeptGeo(d, geoDataRef.current, deptLoadedRef.current)));
        setLoading(false);
      }
      renderAll();
      renderMarkers();
      // Load custom filiale logos/colors (shared across all maps), then points
      base44.entities.FilialeIcon.list('-updated_date', 1000).then(icons => {
        filialeIconsRef.current = buildFilialeIconMap(icons || []);
        renderMarkers();
      }).catch(() => {});
      // Load global Pôle Agri points (shared layer across all maps)
      base44.entities.PoleAgriPoint.list('-updated_date', 5000).then(pts => {
        globalPointsRef.current = pts || [];
        setGlobalPoints(pts || []);
        renderMarkers();
      }).catch(() => {});
      // Fit to data if no saved view
      if (!mv && Object.keys(syncCV(ovs).cV).length) {
        try {
          const layers = Object.values(allLRef.current).map(x => x.layer);
          if (layers.length) map.fitBounds(L.featureGroup(layers).getBounds(), { padding: [30, 30] });
        } catch (e) {}
      }
    };
    init();

    return () => { map.remove(); mapRef.current = null; setMapReady(false); isoGroupsRef.current = {}; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tile change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) { map.removeLayer(tileLayerRef.current); tileLayerRef.current = null; }
    const t = TILES[tile];
    if (t) { tileLayerRef.current = window.L.tileLayer(t.url, t.opts).addTo(map); tileLayerRef.current.bringToBack(); }
  }, [tile]);

  // Force Leaflet to recompute tile rendering when edit mode / sidebar toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    setTimeout(() => map.invalidateSize(), 200);
  }, [editMode, sidebarOpen]);

  // Re-render layers when overlays or style change
  useEffect(() => { renderAll(); }, [overlays, renderAll]);
  useEffect(() => { renderAll(); }, [style, renderAll]);
  useEffect(() => { renderMarkers(); }, [markers, renderMarkers]);

  // Sync contours toggle with style.bordersOn
  useEffect(() => { setStyle(s => ({ ...s, bordersOn: layers.contours })); }, [layers.contours]);

  // Department contours
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!layers.departements) { deptLayerRef.current.clearLayers(); return; }
    const { cV } = syncCV(overlaysRef.current);
    if (!Object.keys(cV).length) { toast({ title: 'Importez des données d\'abord', variant: 'destructive' }); setLayers(l => ({ ...l, departements: false })); return; }
    const depts = [...new Set(Object.keys(cV).map(c => c.slice(0, 2)))];
    (async () => {
      await Promise.all(depts.map(d => fetchDeptBoundary(d, deptGeoDataRef.current, deptGeoLoadedRef.current)));
      deptLayerRef.current.clearLayers();
      depts.forEach(d => {
        const feat = deptGeoDataRef.current[d];
        if (!feat) return;
        window.L.geoJSON(feat, { pane: 'deptPane', style: { fill: false, color: '#f97316', weight: 4, opacity: 0.85, dashArray: '12 6' } })
          .bindTooltip(`<b>${d}</b>`, { sticky: true, direction: 'top' })
          .addTo(deptLayerRef.current);
      });
    })();
  }, [layers.departements, overlays, toast]);

  // Cantons + Anc. cantons (both sourced from canton GeoJSON, distinct styles)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const renderCantons = async (layerRef, color, weight, dash) => {
      const { cV } = syncCV(overlaysRef.current);
      const depts = Object.keys(cV).length
        ? [...new Set(Object.keys(cV).map(c => c.slice(0, 2)))]
        : [...deptLoadedRef.current];
      if (!depts.length) { toast({ title: 'Importez ou chargez des données d\'abord', variant: 'destructive' }); setLayers(l => ({ ...l, cantons: false, ancCantons: false })); return; }
      await Promise.all(depts.map(d => fetchCantons(d, cantonGeoDataRef.current, cantonGeoLoadedRef.current)));
      layerRef.current.clearLayers();
      depts.forEach(d => {
        const gj = cantonGeoDataRef.current[d];
        if (!gj || !gj.features) return;
        window.L.geoJSON(gj, { pane: 'cantonPane', style: { fill: false, color, weight, opacity: 0.7, dashArray: dash } })
          .addTo(layerRef.current);
      });
    };
    if (layers.cantons) renderCantons(cantonLayerRef, '#10b981', 2.5, null);
    else cantonLayerRef.current.clearLayers();
    if (layers.ancCantons) renderCantons(ancCantonLayerRef, '#fbbf24', 2, '8 4');
    else ancCantonLayerRef.current.clearLayers();
  }, [layers.cantons, layers.ancCantons, overlays, toast]);

  // Search commune in edit mode
  useEffect(() => {
    if (!searchQuery || searchQuery.length < 2) { setSearchResults([]); return; }
    const q = searchQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const res = Object.entries(geoDataRef.current).filter(([code, f]) => {
      const n = (f.properties?.nom || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      return n.startsWith(q) || code.startsWith(searchQuery);
    }).slice(0, 10).map(([code, f]) => ({ code, nom: f.properties?.nom || code, dept: code.slice(0, 2), assigned: syncCV(overlaysRef.current).cV[code] }));
    setSearchResults(res);
  }, [searchQuery]);

  // Import one or several files at once. Each file that carries sectors
  // becomes its own layer; markers from all files are merged. Commune
  // geometry is fetched once for the union of the departments.
  const handleImport = async (fileList, codeType) => {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    setLoading(true);
    setImportLog([]);
    const onLog = (msg, type) => setImportLog(prev => [...prev, { msg, type }]);
    const newOverlays = [];
    const allMarkers = [];
    const allDepts = new Set();
    let failed = 0;

    for (const file of files) {
      try {
        if (files.length > 1) onLog(`── ${file.name} ──`, '');
        const res = await parseImportFile(file, codeType, onLog);
        const { name, cV } = res;
        (res.departments || []).forEach(d => allDepts.add(d));
        (res.markers || []).forEach(m => allMarkers.push(m));
        if (Object.keys(cV || {}).length) {
          const ov = { id: Date.now() + newOverlays.length, name, cV, vColors: {}, opacity: style.fillOpacity, visible: true };
          ensureOverlayColors(ov);
          newOverlays.push(ov);
          onLog(`✅ ${Object.keys(cV).length} communes importées`, 'ok');
        }
      } catch (err) {
        failed++;
        onLog(`❌ ${file.name} : ${err.message}`, 'err');
      }
    }

    try {
      if (allDepts.size) {
        onLog(`Chargement de ${allDepts.size} département(s)...`, '');
        await Promise.all([...allDepts].map(d => fetchDeptGeo(d, geoDataRef.current, deptLoadedRef.current)));
      }
      if (allMarkers.length) {
        setMarkers(prev => {
          const next = [...prev, ...allMarkers];
          markersRef.current = next;
          setTimeout(renderMarkers, 0);
          return next;
        });
      }
      if (newOverlays.length) {
        setOverlaysHist(prev => {
          const next = [...prev, ...newOverlays];
          overlaysRef.current = next;
          setTimeout(() => {
            renderAll();
            try {
              const layers = Object.values(allLRef.current).map(x => x.layer);
              if (layers.length) mapRef.current.fitBounds(window.L.featureGroup(layers).getBounds(), { padding: [30, 30] });
            } catch (e) {}
          }, 50);
          return next;
        });
      } else if (allMarkers.length) {
        setTimeout(() => {
          try {
            const pts = allMarkers.map(mk => [mk.lat, mk.lng]);
            if (pts.length) mapRef.current.fitBounds(window.L.latLngBounds(pts), { padding: [50, 50] });
          } catch (e) {}
        }, 60);
      }
      if (files.length > 1) {
        onLog(`${files.length - failed}/${files.length} fichier(s) importé(s)`, failed ? 'warn' : 'ok');
      }
      if (failed === files.length) {
        toast({ title: 'Erreur import', description: 'Aucun fichier exploitable', variant: 'destructive' });
      }
      setSidebarTab('legend');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!onSave) return;
    setSaving(true);
    try {
      const map = mapRef.current;
      const c = map.getCenter();
      const departments = [...deptLoadedRef.current];
      const overlaysRaw = serializeOverlays(overlays);
      const markersRaw = serializeMarkers(markersRef.current);
      const isoRaw = JSON.stringify(isoPoints);
      const mapView = serializeMapView(c.lat, c.lng, map.getZoom());
      const deptsStr = JSON.stringify(departments);

      if (serializeOnly) {
        // Public edit: backend function handles storage.
        await onSave({ overlays: overlaysRaw, mapView, departments: deptsStr, markers: markersRaw, isochrones: isoRaw });
      } else {
        // Try storing the data inline in the DB first (writes are free — no
        // integration credits). Only if the entity field is too large do we
        // fall back to uploading files (~1 credit each). Keeps small/medium
        // maps at 0 credit per save while never breaking large ones.
        try {
          await onSave({ overlays: overlaysRaw, mapView, departments: deptsStr, markers: markersRaw, isochrones: isoRaw });
        } catch {
          const overlays_ = await storeLargeField(overlaysRaw, 'overlays.json');
          const markers_ = await storeLargeField(markersRaw, 'markers.json');
          const iso_ = await storeLargeField(isoRaw, 'isochrones.json');
          await onSave({ overlays: overlays_, mapView, departments: deptsStr, markers: markers_, isochrones: iso_ });
        }
      }
      toast({ title: 'Carte enregistrée ✓' });
    } catch (e) {
      toast({ title: 'Erreur sauvegarde', description: e.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const handleShare = () => {
    if (!record?.shareToken) { toast({ title: 'Enregistrez la carte pour obtenir un lien', variant: 'destructive' }); return; }
    const url = `${window.location.origin}/public/${record.shareToken}`;
    navigator.clipboard.writeText(url).then(() => toast({ title: 'Lien public copié ✓' })).catch(() => toast({ title: url }));
  };
  const handleShareEditable = () => {
    if (!record?.shareToken) { toast({ title: 'Enregistrez la carte pour obtenir un lien', variant: 'destructive' }); return; }
    const url = `${window.location.origin}/public/${record.shareToken}/edit`;
    navigator.clipboard.writeText(url).then(() => toast({ title: 'Lien public modifiable copié ✓' })).catch(() => toast({ title: url }));
  };

  const toggleVendor = (name) => {
    if (activeV === name) { setActiveV(null); activeVRef.current = null; renderAll(); }
    else { setActiveV(name); activeVRef.current = name; applyActiveV(name); fitToVendor(name); }
  };
  const showAll = () => { setActiveV(null); activeVRef.current = null; renderAll(); };
  const fitToVendor = (name) => {
    const layers = Object.entries(allLRef.current).filter(([, v]) => v.vendeur === name).map(([, v]) => v.layer);
    if (layers.length) try { mapRef.current.fitBounds(window.L.featureGroup(layers).getBounds(), { padding: [40, 40] }); } catch (e) {}
  };
  const resetView = () => {
    showAll();
    const layers = Object.values(allLRef.current).map(x => x.layer);
    if (layers.length) try { mapRef.current.fitBounds(window.L.featureGroup(layers).getBounds(), { padding: [30, 30] }); } catch (e) {}
    else mapRef.current.setView([46.8, -0.5], 8);
  };

  const toggleOverlayVisible = (id) => setOverlaysHist(prev => { const next = prev.map(o => o.id === id ? { ...o, visible: !o.visible } : o); overlaysRef.current = next; setTimeout(renderAll, 0); return next; });
  const removeOverlay = (id) => setOverlaysHist(prev => { const next = prev.filter(o => o.id !== id); overlaysRef.current = next; setTimeout(renderAll, 0); return next; });
  const changeOpacity = (id, val) => setOverlaysHist(prev => { const next = prev.map(o => o.id === id ? { ...o, opacity: parseInt(val) / 100 } : o); overlaysRef.current = next; setTimeout(renderAll, 0); return next; });
  // Remove a vendor from one layer: drop every commune assigned to them and
  // their colour. Goes through the history stack so Ctrl+Z restores it.
  const removeVendor = (id, vendeur) => {
    setActiveV(prev => (prev === vendeur ? null : prev));
    setOverlaysHist(prev => {
      const next = prev.map(o => {
        if (o.id !== id) return o;
        const cV = {};
        Object.entries(o.cV || {}).forEach(([code, v]) => { if (v !== vendeur) cV[code] = v; });
        const vColors = { ...(o.vColors || {}) };
        delete vColors[vendeur];
        return { ...o, cV, vColors };
      });
      overlaysRef.current = next;
      setTimeout(renderAll, 0);
      return next;
    });
    toast({ title: `Commercial « ${vendeur} » supprimé` });
  };

  const changeColor = (id, vendeur, c) => setOverlaysHist(prev => { const next = prev.map(o => o.id === id ? { ...o, vColors: { ...o.vColors, [vendeur]: c } } : o); overlaysRef.current = next; setTimeout(renderAll, 0); return next; });

  const tableChangeVendeur = (code, vendeur) => {
    if (vendeur === '__new__') {
      const v = window.prompt('Nom du nouveau commercial :', '');
      if (!v || !v.trim()) return;
      vendeur = v.trim();
    }
    setOverlaysHist(prev => {
      let next = [...prev];
      if (!next.length) next.push({ id: Date.now(), name: 'Secteurs', cV: {}, vColors: {}, opacity: style.fillOpacity, visible: true });
      next = next.map((o, i) => {
        if (i !== next.length - 1) { const cV = { ...o.cV }; delete cV[code]; return { ...o, cV }; }
        return { ...o, cV: { ...o.cV, [code]: vendeur } };
      });
      ensureOverlayColors(next[next.length - 1]);
      overlaysRef.current = next;
      setTimeout(renderAll, 0);
      return next;
    });
    toast({ title: `"${geoDataRef.current[code]?.properties?.nom || code}" → ${vendeur}` });
  };
  const tableRemove = (code) => setOverlaysHist(prev => { const next = prev.map(o => { const cV = { ...o.cV }; delete cV[code]; return { ...o, cV }; }); overlaysRef.current = next; setTimeout(renderAll, 0); return next; });

  const clearAll = () => {
    setOverlaysHist(prev => { overlaysRef.current = []; setTimeout(renderAll, 0); return []; });
    setMarkers(prev => { markersRef.current = []; setTimeout(renderMarkers, 0); return []; });
    toast({ title: 'Toutes les données effacées' });
  };

  // Resolve a commune by fuzzy name or code from loaded geo data
  const resolveCommune = (query) => {
    if (!query) return null;
    const q = query.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const code = query.trim().padStart(5, '0');
    if (/^[0-9A-Z]{5}$/.test(code) && geoDataRef.current[code]) return code;
    let best = null, bestScore = Infinity;
    for (const [c, f] of Object.entries(geoDataRef.current)) {
      const n = (f.properties?.nom || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (n === q) return c;
      if (n.startsWith(q) && n.length - q.length < bestScore) { best = c; bestScore = n.length - q.length; }
      else if (n.includes(q) && !best) best = c;
    }
    return best;
  };

  // Apply an action returned by the AI chatbot
  const handleChatAction = (action) => {
    try {
      if (action.action === 'assign') {
        const code = resolveCommune(action.commune);
        if (!code) { toast({ title: `Commune « ${action.commune} » introuvable`, variant: 'destructive' }); return; }
        const vendeur = action.vendor?.trim();
        if (!vendeur) { toast({ title: 'Commercial manquant', variant: 'destructive' }); return; }
        const nom = geoDataRef.current[code].properties?.nom || code;
        setOverlaysHist(prev => {
          let next = [...prev];
          if (!next.length) next.push({ id: Date.now(), name: 'Secteurs', cV: {}, vColors: {}, opacity: styleRef.current.fillOpacity, visible: true });
          next = next.map((o, i) => {
            if (i !== next.length - 1) { const cV = { ...o.cV }; delete cV[code]; return { ...o, cV }; }
            return { ...o, cV: { ...o.cV, [code]: vendeur } };
          });
          ensureOverlayColors(next[next.length - 1]);
          overlaysRef.current = next;
          setTimeout(renderAll, 0);
          return next;
        });
        toast({ title: `"${nom}" → ${vendeur}` });
      } else if (action.action === 'remove') {
        const code = resolveCommune(action.commune);
        if (!code) { toast({ title: `Commune introuvable`, variant: 'destructive' }); return; }
        tableRemove(code);
      } else if (action.action === 'setColor') {
        changeColor(overlays[overlays.length - 1]?.id, action.vendor, action.color);
      } else if (action.action === 'showOnly') {
        toggleVendor(action.vendor);
      } else if (action.action === 'showAll') {
        showAll();
      } else if (action.action === 'rename') {
        const oldName = action.vendor?.trim();
        const newName = action.newName?.trim();
        if (!oldName || !newName) return;
        setOverlaysHist(prev => {
          const next = prev.map(o => {
            const cV = {}; Object.entries(o.cV || {}).forEach(([c, v]) => { cV[c] = v === oldName ? newName : v; });
            const vColors = {}; Object.entries(o.vColors || {}).forEach(([v, col]) => { vColors[v === oldName ? newName : v] = col; });
            return { ...o, cV, vColors };
          });
          overlaysRef.current = next;
          setTimeout(renderAll, 0);
          return next;
        });
        toast({ title: `${oldName} → ${newName}` });
      }
    } catch (e) {
      toast({ title: 'Action échouée', description: e.message, variant: 'destructive' });
    }
  };

  const selectFromSearch = async (code, nom) => {
    setSearchQuery(''); setSearchResults([]);
    const dept = code.slice(0, 2);
    if (!deptLoadedRef.current.has(dept)) {
      setLoading(true); await fetchDeptGeo(dept, geoDataRef.current, deptLoadedRef.current); setLoading(false);
    }
    if (editMode) {
      const currentV = syncCV(overlaysRef.current).cV[code] || null;
      handleEditClick(code, nom, currentV);
      const f = geoDataRef.current[code];
      if (f) try { mapRef.current.fitBounds(window.L.geoJSON(f).getBounds(), { maxZoom: 12, padding: [60, 60] }); } catch (e) {}
    } else {
      const f = geoDataRef.current[code];
      if (f) { try { mapRef.current.fitBounds(window.L.geoJSON(f).getBounds(), { maxZoom: 12, padding: [60, 60] }); } catch (e) {} }
    }
  };

  const vendors = [...new Set(overlays.flatMap(o => Object.values(o.cV || {})))].sort();
  const accent = record?.accentColor || '#f43f5e';
  const chatVendors = vendors.map(name => ({ name, count: overlays.reduce((s, o) => s + Object.values(o.cV || {}).filter(v => v === name).length, 0) }));
  const communeNames = Object.values(geoDataRef.current).map(f => f.properties?.nom).filter(Boolean);

  return (
    <div className="fixed inset-0 flex flex-col bg-slate-950 text-slate-200 overflow-hidden" style={{ fontFamily: 'Inter, system-ui, sans-serif' }}>
      {/* Header */}
      <header className="h-12 px-3 sm:px-4 flex items-center justify-between bg-slate-950/92 backdrop-blur border-b border-slate-800/60 shrink-0 z-[900]">
        <div className="flex items-center gap-2 min-w-0">
          <button onClick={() => window.history.back()} className="text-slate-500 hover:text-slate-200 p-1.5 rounded-lg hover:bg-slate-800/60 shrink-0">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <h1 className="text-sm font-extrabold tracking-wide uppercase truncate">
            {record?.title || 'Nouvelle carte'}
          </h1>
          {record && <span className="hidden sm:inline text-[10px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full uppercase tracking-wide">Secteurs</span>}
        </div>
        <div className="flex items-center gap-0.5">
          <IconBtn onClick={resetView} title="Vue globale"><MapPin className="w-4 h-4" /></IconBtn>
          {!readOnly && (
            <>
              <IconBtn onClick={undo} title="Annuler (Ctrl+Z)" disabled={!canUndo}><Undo2 className="w-4 h-4" /></IconBtn>
              <IconBtn onClick={redo} title="Rétablir (Ctrl+Y)" disabled={!canRedo}><Redo2 className="w-4 h-4" /></IconBtn>
            </>
          )}
          {!readOnly && (
            <IconBtn onClick={() => setEditMode(!editMode)} active={editMode} title="Éditer communes"><Pencil className="w-4 h-4" /></IconBtn>
          )}
          <IconBtn onClick={() => setIsoActive(a => !a)} active={isoActive} title="Isochrones (temps de trajet)"><Timer className="w-4 h-4" /></IconBtn>
          <IconBtn onClick={() => setTableOpen(!tableOpen)} active={tableOpen} title="Tableau"><Table2 className="w-4 h-4" /></IconBtn>
          <IconBtn onClick={() => setShowExport(true)} title="Exporter"><Download className="w-4 h-4" /></IconBtn>
          {!readOnly && (
            <IconBtn onClick={() => setSettingsOpen(!settingsOpen)} active={settingsOpen} title="Style"><Settings2 className="w-4 h-4" /></IconBtn>
          )}
          <div className="w-px h-5 bg-slate-700/50 mx-1.5" />
          {!readOnly && (
            <Button size="sm" onClick={handleSave} disabled={saving} className="h-8 gap-1.5 text-xs" style={{ background: `linear-gradient(135deg, ${accent}, #e11d48)` }}>
              <Save className="w-3.5 h-3.5" /> {saving ? '...' : 'Enregistrer'}
            </Button>
          )}
          {record?.shareToken && (
            <Button size="sm" variant="outline" onClick={handleShare} className="h-8 gap-1.5 text-xs ml-1 border-slate-700 bg-slate-800/40 text-slate-200 hover:bg-slate-700/40">
              <Share2 className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Partager</span>
            </Button>
          )}
          {record?.shareToken && (
            <Button size="sm" variant="outline" onClick={handleShareEditable} title="Copier le lien public modifiable" className="h-8 gap-1.5 text-xs ml-1 border-amber-600/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20">
              <Link2 className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Lien modifiable</span>
            </Button>
          )}
        </div>
      </header>

      {/* Layer & data panel */}
      <LayerPanel
        layers={layers}
        onToggleLayer={(key) => setLayers(l => ({ ...l, [key]: !l[key] }))}
        overlays={overlays}
        onManage={() => setTableOpen(true)}
        onClearAll={clearAll}
        readOnly={readOnly}
        markerCount={markers.length + globalPoints.length}
      />

      {/* Main */}
      <div className="flex flex-1 overflow-hidden relative">
        {/* NOTE: keep this className constant. Leaflet adds its own classes
            (leaflet-container…) imperatively; a changing React className would
            wipe them, breaking tile sizing (max-width) → black map. Cursor is
            driven via inline style instead. */}
        <div ref={containerRef} className="flex-1 z-[1]" style={{ background: '#1a1a2e', cursor: (editMode || isoActive) ? 'crosshair' : undefined }} />

        {/* Isochrone control panel */}
        {isoActive && (
          <div className="absolute top-3 left-3 z-[820] w-64 rounded-2xl bg-slate-900/95 backdrop-blur border border-slate-700/60 shadow-2xl p-3">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5 text-slate-100 font-bold text-sm"><Timer className="w-4 h-4 text-green-400" /> Isochrones</div>
              <button onClick={() => setIsoActive(false)} className="text-slate-500 hover:text-slate-200 p-1 rounded-lg hover:bg-slate-800"><X className="w-4 h-4" /></button>
            </div>
            <div className="text-[11px] text-slate-400 mb-2">Cliquez sur la carte <b>ou</b> cherchez une adresse pour ajouter un départ. Vous pouvez en cumuler plusieurs.</div>

            {/* Address search (BAN) */}
            <div className="relative mb-3">
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/40 px-2">
                <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <input
                  value={isoAddr}
                  onChange={(e) => setIsoAddr(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && isoSuggests[0]) pickSuggestion(isoSuggests[0]); }}
                  placeholder="Rechercher une adresse…"
                  className="flex-1 bg-transparent text-[12px] text-slate-100 placeholder-slate-500 py-1.5 outline-none"
                />
              </div>
              {isoSuggests.length > 0 && (
                <div className="absolute z-[10] mt-1 left-0 right-0 rounded-lg border border-slate-700 bg-slate-900 shadow-xl overflow-hidden max-h-52 overflow-y-auto">
                  {isoSuggests.map((s, i) => (
                    <button key={i} onClick={() => pickSuggestion(s)} className="block w-full text-left px-2.5 py-1.5 text-[11px] text-slate-300 hover:bg-slate-800 border-b border-slate-800/60 last:border-0">{s.label}</button>
                  ))}
                </div>
              )}
            </div>

            <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide mb-1">Mode</div>
            <div className="grid grid-cols-3 gap-1.5 mb-3">
              {[{ k: 'driving-car', I: Car, l: 'Voiture' }, { k: 'cycling-regular', I: Bike, l: 'Vélo' }, { k: 'foot-walking', I: Footprints, l: 'À pied' }].map(({ k, I, l }) => (
                <button key={k} onClick={() => setIsoProfile(k)} className={cn('flex flex-col items-center gap-1 py-1.5 rounded-lg text-[10px] border transition-colors', isoProfile === k ? 'border-green-500 bg-green-500/15 text-green-300' : 'border-slate-700 bg-slate-800/40 text-slate-400 hover:bg-slate-700/40')}>
                  <I className="w-4 h-4" /> {l}
                </button>
              ))}
            </div>

            <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide mb-1">Durées (min) · max 4</div>
            {isoRanges.some(m => m > 60) && (
              <div className="text-[9px] text-amber-400/80 mb-1 leading-snug">Au-delà de 60 min : zone approchée (le service public plafonne à 60 min), calcul plus long.</div>
            )}
            <div className="flex flex-wrap gap-1.5 mb-3">
              {[5, 10, 15, 20, 30, 45, 60, 90, 120].map(mnt => {
                const on = isoRanges.includes(mnt);
                return (
                  <button
                    key={mnt}
                    onClick={() => setIsoRanges(prev => on ? prev.filter(x => x !== mnt) : (prev.length >= 4 ? prev : [...prev, mnt].sort((a, b) => a - b)))}
                    className={cn('px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors', on ? 'border-green-500 bg-green-500/15 text-green-300' : 'border-slate-700 bg-slate-800/40 text-slate-400 hover:bg-slate-700/40')}
                  >{mnt}</button>
                );
              })}
            </div>

            {isoPoints.length > 0 && (
              <div className="mb-3">
                <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide mb-1">Légende</div>
                <div className="flex flex-col gap-1 mb-2">
                  {[...isoRanges].sort((a, b) => a - b).map((mnt, i) => (
                    <div key={mnt} className="flex items-center gap-2 text-[11px] text-slate-300">
                      <span className="w-3 h-3 rounded-sm" style={{ background: ISO_COLORS[i % ISO_COLORS.length], opacity: 0.6 }} /> ≤ {mnt} min
                    </div>
                  ))}
                </div>
                <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide mb-1">Points de départ ({isoPoints.length})</div>
                <div className="flex flex-col gap-1 max-h-40 overflow-y-auto">
                  {isoPoints.map(p => {
                    const editing = renamingId === p.id;
                    const commit = () => { const v = renameVal.trim(); if (v) renameIsoPoint(p.id, v); setRenamingId(null); };
                    return (
                      <div key={p.id} className="flex items-center gap-2 text-[11px] text-slate-300 bg-slate-800/40 rounded-lg px-2 py-1">
                        <MapPin className="w-3 h-3 text-green-400 shrink-0" />
                        {editing ? (
                          <input
                            autoFocus
                            value={renameVal}
                            onChange={(e) => setRenameVal(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setRenamingId(null); }}
                            onBlur={commit}
                            className="flex-1 bg-slate-900 border border-slate-600 rounded px-1.5 py-0.5 text-[11px] text-slate-100 outline-none min-w-0"
                          />
                        ) : (
                          <span className="flex-1 truncate cursor-text" title="Cliquer pour renommer" onClick={() => { setRenamingId(p.id); setRenameVal(p.label); }}>{p.label}</span>
                        )}
                        {!editing && (
                          <button onClick={() => { setRenamingId(p.id); setRenameVal(p.label); }} className="text-slate-500 hover:text-slate-200 shrink-0" title="Renommer"><Pencil className="w-3 h-3" /></button>
                        )}
                        <button onClick={() => removeIsoPoint(p.id)} className="text-slate-500 hover:text-rose-400 shrink-0" title="Supprimer"><X className="w-3.5 h-3.5" /></button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              {isoBusy && <span className="text-[11px] text-green-400 inline-flex items-center gap-1"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Calcul…</span>}
              <div className="flex-1" />
              {isoPoints.length > 0 && (
                <button onClick={clearIsochrones} disabled={isoBusy} className="text-[11px] text-slate-300 bg-slate-800/60 hover:bg-slate-700 rounded-lg px-2 py-1 inline-flex items-center gap-1 disabled:opacity-50"><Eraser className="w-3.5 h-3.5" /> Tout effacer</button>
              )}
            </div>
          </div>
        )}

        {/* Sidebar */}
        {!readOnly && (
          <aside className={cn('absolute lg:relative top-0 right-0 h-full w-[320px] bg-slate-900/96 backdrop-blur border-l border-slate-800/60 flex flex-col z-[850] transition-transform', sidebarOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0 lg:w-0 lg:border-l-0 overflow-hidden')}>
            <div className="flex border-b border-slate-800/60 bg-slate-950/40 shrink-0">
              <TabBtn active={sidebarTab === 'legend'} onClick={() => setSidebarTab('legend')} icon={<MapPin className="w-3.5 h-3.5" />}>Secteurs</TabBtn>
              <TabBtn active={sidebarTab === 'import'} onClick={() => setSidebarTab('import')} icon={<Download className="w-3.5 h-3.5" />}>Import</TabBtn>
            </div>
            {sidebarTab === 'legend' && <LegendSidebar overlays={overlays} activeV={activeV} onToggleVendor={toggleVendor} onShowAll={showAll} onToggleOverlayVisible={toggleOverlayVisible} onRemoveOverlay={removeOverlay} onChangeOpacity={changeOpacity} onChangeColor={changeColor} onRemoveVendor={removeVendor} readOnly={readOnly} />}
            {sidebarTab === 'import' && <ImportPanel onImport={handleImport} importLog={importLog} loading={loading} />}
          </aside>
        )}
        {readOnly && (
          <aside className="w-[300px] bg-slate-900/96 backdrop-blur border-l border-slate-800/60 flex flex-col shrink-0">
            <div className="px-3 py-2.5 border-b border-slate-800/60 bg-slate-950/40">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">Légende</span>
            </div>
            <LegendSidebar overlays={overlays} activeV={activeV} onToggleVendor={toggleVendor} onShowAll={showAll} onToggleOverlayVisible={toggleOverlayVisible} onRemoveOverlay={removeOverlay} onChangeOpacity={changeOpacity} onChangeColor={changeColor} onRemoveVendor={removeVendor} readOnly={readOnly} />
          </aside>
        )}
      </div>

      {/* Mobile sidebar toggle */}
      {!readOnly && (
        <button onClick={() => setSidebarOpen(o => !o)} className="lg:hidden absolute top-[60px] right-2.5 z-[860] bg-slate-900/90 border border-slate-700/60 rounded-lg p-2 text-slate-300">
          {sidebarOpen ? <X className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
        </button>
      )}

      {/* Edit bar */}
      {editMode && !readOnly && (
        <div className="fixed bottom-7 left-1/2 -translate-x-1/2 z-[900] bg-slate-900 border border-violet-500/30 rounded-2xl px-4 py-2.5 flex items-center gap-3 flex-wrap shadow-2xl max-w-[92vw]">
          <span className="text-xs font-semibold text-violet-300">✏️ Édition</span>
          <div className="flex gap-1">
            <button onClick={() => setEditAction('add')} className={cn('px-2.5 py-1.5 rounded-lg text-xs font-semibold transition', editAction === 'add' ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40' : 'bg-slate-800/60 text-slate-400')}><Plus className="w-3 h-3 inline mr-1" />Ajouter</button>
            <button onClick={() => setEditAction('remove')} className={cn('px-2.5 py-1.5 rounded-lg text-xs font-semibold transition', editAction === 'remove' ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40' : 'bg-slate-800/60 text-slate-400')}><Minus className="w-3 h-3 inline mr-1" />Retirer</button>
          </div>
          {editAction === 'add' && (
            <>
              <select value={editVendor} onChange={(e) => setEditVendor(e.target.value)} className="bg-slate-950/60 border border-slate-700/60 rounded-lg px-2 py-1.5 text-xs text-slate-200">
                <option value="">— Commercial —</option>
                {vendors.map(v => <option key={v} value={v}>{v}</option>)}
                <option value="__new__">＋ Nouveau...</option>
              </select>
              {editVendor === '__new__' && (
                <Input value={newVendorName} onChange={(e) => setNewVendorName(e.target.value)} placeholder="Nom..." className="h-8 w-32 text-xs bg-slate-950/60 border-slate-700/60" />
              )}
            </>
          )}
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
            <input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Rechercher commune..." className="bg-slate-950/60 border border-slate-700/60 rounded-lg pl-7 pr-3 py-1.5 text-xs text-slate-200 w-44" />
            {searchResults.length > 0 && (
              <div className="absolute top-full mt-1 left-0 right-0 bg-slate-900 border border-slate-700/60 rounded-lg shadow-2xl max-h-56 overflow-y-auto z-10">
                {searchResults.map(r => (
                  <button key={r.code} onClick={() => selectFromSearch(r.code, r.nom)} className="w-full text-left px-3 py-2 text-xs hover:bg-sky-500/10 border-b border-slate-800/40">
                    <span className="text-slate-200">{r.nom}</span> <span className="text-slate-500">({r.dept})</span> {r.assigned && <span className="text-emerald-400 text-[10px]">✓ {r.assigned}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Loading overlay */}
      {loading && (
        <div className="absolute bottom-8 right-[330px] z-[500] bg-slate-950/85 backdrop-blur text-slate-400 text-xs px-4 py-2 rounded-lg border border-slate-800/60 flex items-center gap-2">
          <div className="w-3.5 h-3.5 border-2 border-slate-600 border-t-slate-300 rounded-full animate-spin" /> Chargement...
        </div>
      )}

      {readOnly && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-[500] text-[10px] text-slate-400/80 bg-slate-950/60 backdrop-blur px-3 py-1 rounded-full border border-slate-800/50 pointer-events-none whitespace-nowrap">
          Pôle Agricole · Groupe Dubreuil
        </div>
      )}

      {/* Drawers & modals */}
      <DataTableDrawer open={tableOpen} overlays={overlays} geoData={geoDataRef.current} onClose={() => setTableOpen(false)} onChangeVendeur={tableChangeVendeur} onRemove={tableRemove} readOnly={readOnly} />
      {!readOnly && <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} style={style} onStyle={setStyle} tile={tile} onTile={setTile} />}
      <ExportModal open={showExport} onClose={() => setShowExport(false)} overlays={overlays} geoData={geoDataRef.current} title={record?.title} accent={accent} />

      {/* AI chatbot */}
      {!readOnly && <ChatbotPanel vendors={chatVendors} communeNames={communeNames} onAction={handleChatAction} />}

      <style>{`
        /* Guard: Tailwind's img{max-width:100%} shrinks Leaflet tiles to 0 if the
           leaflet-container class is ever lost — force tiles to their real size. */
        .leaflet-tile { max-width: none !important; }
        .cmap-popup .leaflet-popup-content-wrapper { border-radius: 14px; box-shadow: 0 8px 32px rgba(0,0,0,.15); }
        .leaflet-control-zoom a { background: rgba(15,23,42,.9)!important; color: #94a3b8!important; border-color: rgba(148,163,184,.08)!important; border-radius: 10px!important; }
        .leaflet-control-zoom a:hover { background: rgba(51,65,85,.95)!important; color: #e2e8f0!important; }
        .pa-marker.leaflet-div-icon { background: transparent; border: none; }
      `}</style>
    </div>
  );
}

function IconBtn({ children, onClick, title, active, disabled }) {
  return (
    <button onClick={onClick} title={title} disabled={disabled} className={cn('w-9 h-9 flex items-center justify-center rounded-lg transition-colors disabled:opacity-30 disabled:pointer-events-none', active ? 'bg-violet-500/20 text-violet-300' : 'text-slate-500 hover:bg-slate-800/60 hover:text-slate-200')}>
      {children}
    </button>
  );
}

function TabBtn({ children, active, onClick, icon }) {
  return (
    <button onClick={onClick} className={cn('flex-1 py-3 px-2 text-xs font-semibold flex flex-col items-center gap-1 border-b-2 transition-colors', active ? 'text-slate-100 border-rose-500 bg-rose-500/5' : 'text-slate-500 border-transparent hover:text-slate-300')}>
      {icon} {children}
    </button>
  );
}

function ptInFeature(lat, lng, feature) {
  const g = feature.geometry;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  for (const poly of polys) if (ptInRing(lat, lng, poly[0])) return true;
  return false;
}
function ptInRing(lat, lng, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function escapeHtml(s) { return String(s).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])); }
function escapeAttr(s) { return String(s).replace(/['"<>]/g, c => ({ "'": '&#39;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c])); }