// Extensible module registry so modules can plug in navigation, export types, and importers
// without modifying existing core allow-lists.

const CORE_ITEM_TYPES = [
  'evening_log',
  'ampel_event',
  'day_check',
  'gold_take',
  'falsett_run',
  'quick_check',
  'weekly_analysis',
  'card',
  'routine',
  'reset_rule',
];

const CORE_MODULE_CODES = [
  'M-A', 'M-B', 'M-C', 'M-D', 'M-E', 'M-F', 'M-G', 'M-H', 'M-I', 'core',
];

class ModuleRegistry {
  constructor() {
    this.modules = [];
    this.byId = new Map();
  }

  register(def) {
    if (!def || !def.id) throw new Error('Module definition requires id');
    if (this.byId.has(def.id)) {
      const idx = this.modules.findIndex((m) => m.id === def.id);
      this.modules[idx] = def;
    } else {
      this.modules.push(def);
    }
    this.byId.set(def.id, def);
    return def;
  }

  get(id) {
    return this.byId.get(id) || null;
  }

  list() {
    return [...this.modules];
  }

  listByGroup(group) {
    return this.modules.filter((m) => m.group === group);
  }

  getExportTypes() {
    const types = new Set(CORE_ITEM_TYPES);
    for (const m of this.modules) {
      if (Array.isArray(m.exportTypes)) {
        for (const t of m.exportTypes) {
          if (typeof t === 'string' && t) types.add(t);
        }
      }
    }
    return types;
  }

  getModuleCodes() {
    const codes = new Set(CORE_MODULE_CODES);
    for (const m of this.modules) {
      if (typeof m.code === 'string' && m.code) codes.add(m.code);
    }
    return codes;
  }

  getImporters() {
    const out = [];
    for (const m of this.modules) {
      if (Array.isArray(m.importers)) {
        for (const imp of m.importers) {
          if (imp && typeof imp.detect === 'function' && typeof imp.import === 'function') {
            out.push({ moduleId: m.id, ...imp });
          }
        }
      }
    }
    return out;
  }
}

export const registry = new ModuleRegistry();
