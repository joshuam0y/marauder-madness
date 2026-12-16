// Online room relay, copied from Starting Five (js/relay.js): every phone joins a topic on a public MQTT relay
// over a secure WebSocket (with fallbacks), and every message is AES-GCM with a key made from the room code.
// Nothing runs on a server; the game runs on the host's phone.
//   const net = Relay.open({ ns, code, onMsg, onUp, onErr });  net.send(obj); net.end();
(function () {
  'use strict';
  
  const MQTT_SRC = 'https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js';
  const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081'];
  let loading = null;
  function loadMqtt() {
    if (window.mqtt) return Promise.resolve();
    return loading || (loading = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = MQTT_SRC; s.onload = res;
      s.onerror = () => { loading = null; rej(new Error('Could not load the online connection. Check the internet and try again.')); };
      document.head.appendChild(s);
    }));
  }
  async function keyFor(ns, code) {
    const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ns + ':' + code));
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  async function seal(key, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12)), data = new TextEncoder().encode(JSON.stringify(obj));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
    const all = new Uint8Array(iv.length + ct.length); all.set(iv); all.set(ct, iv.length);
    let b = ''; all.forEach(x => { b += String.fromCharCode(x); });
    return btoa(b);
  }
  async function open64(key, txt) {
    const all = Uint8Array.from(atob(txt), c => c.charCodeAt(0));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  // o: { ns, code, onMsg(m), onUp(), onErr(err) }. Messages from this phone are dropped before onMsg.
  function open(o) {
    const net = { code: o.code, me: Math.random().toString(36).slice(2, 10), client: null, key: null, up: false, closed: false };
    const topic = o.ns + '/v1/' + o.code;
    net.send = obj => {
      if (!net.client || !net.key || net.closed) return;
      seal(net.key, Object.assign({ from: net.me }, obj)).then(txt => { try { net.client.publish(topic, txt, { qos: 1 }); } catch (e) { /* reconnecting */ } }).catch(() => {});
    };
    net.end = () => { net.closed = true; net.up = false; try { if (net.client) net.client.end(true); } catch (e) { /* gone */ } };
    Promise.all([loadMqtt(), keyFor(o.ns, o.code)]).then(([, key]) => {
      net.key = key;
      const tryBroker = i => {
        if (net.closed) return;
        const client = window.mqtt.connect(BROKERS[i % BROKERS.length], { clientId: o.ns + '_' + net.me + '_' + i, clean: true, connectTimeout: 7000, reconnectPeriod: 2000, keepalive: 20 });
        net.client = client;
        let up = false;
        const giveUp = setTimeout(() => { if (!up && net.client === client && !net.closed && i < BROKERS.length * 2 - 1) { try { client.end(true); } catch (e) { /* gone */ } tryBroker(i + 1); } }, 9000);
        client.on('connect', () => { up = true; clearTimeout(giveUp); client.subscribe(topic, { qos: 1 }, () => { net.up = true; if (o.onUp) o.onUp(); }); });
        client.on('close', () => { net.up = false; });
        client.on('message', (t, buf) => { open64(net.key, buf.toString()).then(m => { if (m && typeof m === 'object' && m.from !== net.me && !net.closed) o.onMsg(m); }).catch(() => {}); });
        client.on('error', () => { /* mqtt.js retries on its own; the timer above moves to another relay if it never connects */ });
      };
      tryBroker(0);
    }).catch(e => { if (o.onErr) o.onErr(e); });
    return net;
  }
  window.Relay = { open, BROKERS, MQTT_SRC };
})();
