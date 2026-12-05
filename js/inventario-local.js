/* ProduPOS · inventario local en IndexedDB
   Al registrar el negocio, el catalogo completo se guarda en el navegador para poder
   consultar y vender sin internet. La escritura es por clave (pid), asi que repetir la
   sincronizacion actualiza y nunca duplica. Al volver la conexion se refresca solo. */
(function (g) {
  "use strict";
  var DB = "produpos-inventario", STORE = "productos", VER = 1;
  var cache = null;

  function abrir() {
    return new Promise(function (res, rej) {
      if (cache) return res(cache);
      if (!g.indexedDB) return rej(new Error("sin indexeddb"));
      var r = g.indexedDB.open(DB, VER);
      r.onupgradeneeded = function () {
        var db = r.result;
        if (!db.objectStoreNames.contains(STORE)) {
          var os = db.createObjectStore(STORE, { keyPath: "pid" });
          os.createIndex("nombre", "nombre", { unique: false });
          os.createIndex("categoria", "categoria", { unique: false });
        }
      };
      r.onsuccess = function () { cache = r.result; res(cache); };
      r.onerror = function () { rej(r.error || new Error("no se pudo abrir")); };
    });
  }

  /* guarda o actualiza sin duplicar: la clave es el pid */
  function sincronizar(lista) {
    lista = (lista || []).filter(function (p) { return p && p.pid; });
    return abrir().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(STORE, "readwrite");
        var os = tx.objectStore(STORE);
        var nuevos = 0;
        lista.forEach(function (p) {
          var req = os.get(p.pid);
          req.onsuccess = function () { if (!req.result) nuevos++; };
          os.put(p);
        });
        tx.oncomplete = function () { res({ total: lista.length, nuevos: nuevos }); };
        tx.onerror = function () { rej(tx.error); };
        tx.onabort = function () { rej(tx.error); };
      });
    });
  }

  function contar() {
    return abrir().then(function (db) {
      return new Promise(function (res) {
        var r = db.transaction(STORE, "readonly").objectStore(STORE).count();
        r.onsuccess = function () { res(r.result || 0); };
        r.onerror = function () { res(0); };
      });
    });
  }

  function leerTodo() {
    return abrir().then(function (db) {
      return new Promise(function (res) {
        var r = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
        r.onsuccess = function () { res(r.result || []); };
        r.onerror = function () { res([]); };
      });
    });
  }

  function estado() {
    return contar().then(function (n) {
      return { productos: n, listo: n > 0, online: !!g.navigator.onLine };
    });
  }

  /* arranque: si hay productos en el negocio, se asegura la copia local;
     al recuperar la conexion se vuelve a sincronizar (idempotente). */
  function auto() {
    var correr = function () {
      try {
        if (!g.PPStore) return;
        var d = g.PPStore.load();
        if (!d || !d.products || !d.products.length) return;
        sincronizar(d.products).catch(function () {});
      } catch (e) {}
    };
    setTimeout(correr, 1500);
    g.addEventListener("online", correr);
    g.addEventListener("pp:sync", correr);
  }

  g.PPInvLocal = { sincronizar: sincronizar, contar: contar, leerTodo: leerTodo, estado: estado, auto: auto };
})(window);
