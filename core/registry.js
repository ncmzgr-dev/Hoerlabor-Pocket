// Extensible module registry so future tabs (song cards, looper, duo games)
// can plug in without modifying existing modules.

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
}

export const registry = new ModuleRegistry();
