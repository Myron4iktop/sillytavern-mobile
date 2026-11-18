// Example interactive cards for models that need a reference.
// Each one uses only inline styles and the controls the app understands.

export const EXAMPLES = {
    glass: {
        name: 'Glass',
        note: 'Modern, soft and translucent. Fits sci-fi, cities, smart homes.',
        html: `<div style="accent-color:#8f9dff;max-width:360px;padding:16px;border-radius:20px;background:linear-gradient(160deg,rgba(120,140,255,.22),rgba(40,40,70,.55));border:1px solid rgba(255,255,255,.18);color:#eef0ff;font-family:system-ui,sans-serif">
<div style="font-size:12px;opacity:.7">Suite 1501 · Climate</div>
<div style="font-size:20px;font-weight:600;margin:2px 0 14px">Evening mode</div>
<label style="display:block;font-size:14px;margin-bottom:4px">Temperature</label>
<input type="range" min="16" max="30" value="22" aria-label="Temperature" style="width:100%">
<label style="display:flex;justify-content:space-between;align-items:center;margin:12px 0;font-size:14px">Mood lighting <input type="checkbox" checked aria-label="Mood lighting"></label>
<select aria-label="Music" style="width:100%;padding:8px;border-radius:10px;background:rgba(255,255,255,.08);color:#eef0ff;border:1px solid rgba(255,255,255,.2)"><option>Lo-fi rain</option><option>Jazz bar</option><option>Silence</option></select>
<label style="display:block;font-size:14px;margin:12px 0 4px">Door PIN</label>
<input type="password" inputmode="numeric" aria-label="Door PIN" placeholder="••••" style="width:100%;padding:8px;border-radius:10px;background:rgba(255,255,255,.08);color:#eef0ff;border:1px solid rgba(255,255,255,.2);letter-spacing:4px">
<div style="display:flex;gap:8px;margin-top:14px">
<button style="flex:1;padding:10px;border-radius:12px;border:0;background:#8f9dff;color:#14162b;font-weight:600">Apply</button>
<button style="flex:1;padding:10px;border-radius:12px;border:1px solid rgba(255,255,255,.3);background:none;color:#eef0ff">Cancel</button>
</div></div>`,
    },
    parchment: {
        name: 'Parchment',
        note: 'Warm paper and ink. Fits fantasy, taverns, letters, quests.',
        html: `<div style="color-scheme:light;accent-color:#7a1f1f;max-width:360px;padding:16px 18px;border-radius:6px;background:#f1e4c3;color:#3b2a14;border:2px solid #b8955a;box-shadow:inset 0 0 24px rgba(120,80,20,.25);font-family:Georgia,serif">
<div style="text-align:center;font-size:19px;font-weight:bold;letter-spacing:.5px">The Gilded Flagon</div>
<div style="text-align:center;font-style:italic;font-size:13px;margin-bottom:12px">What will it be, traveller?</div>
<label style="display:block;font-size:14px">Coin to spend</label>
<input type="range" min="0" max="20" value="5" aria-label="Coin to spend" style="width:100%">
<label style="display:block;font-size:14px;margin-top:10px">Drink</label>
<select aria-label="Drink" style="width:100%;padding:6px;background:#fbf3df;color:#3b2a14;border:1px solid #b8955a;border-radius:4px;font-family:Georgia,serif"><option>Honey mead</option><option>Dark ale</option><option>Elderflower wine</option></select>
<label style="display:block;margin:10px 0;font-size:14px"><input type="checkbox" aria-label="Rent a room"> Rent a room for the night</label>
<input type="text" aria-label="Words for the barkeep" placeholder="A word for the barkeep…" style="width:100%;padding:6px;background:#fbf3df;border:1px solid #b8955a;border-radius:4px;color:#3b2a14">
<div style="display:flex;gap:8px;margin-top:12px">
<button style="flex:1;padding:8px;background:#7a1f1f;color:#f6e7c1;border:1px solid #4d1010;border-radius:4px;font-family:Georgia,serif">Order</button>
<button style="flex:1;padding:8px;background:none;color:#3b2a14;border:1px solid #b8955a;border-radius:4px;font-family:Georgia,serif">Ask for rumours</button>
</div></div>`,
    },
    terminal: {
        name: 'Terminal',
        note: 'Retro green screen. Fits hacking, ships, bunkers, cyberpunk.',
        html: `<div style="accent-color:#5cff8a;max-width:360px;padding:14px;background:#06110a;color:#5cff8a;border:1px solid #1f6b3a;border-radius:8px;font-family:ui-monospace,Menlo,monospace;font-size:13px;text-shadow:0 0 6px rgba(92,255,138,.45)">
<div>&gt; ARES-7 DOOR CONTROL v2.4</div>
<div style="opacity:.7;margin-bottom:10px">&gt; AUTH: GUEST · 3 attempts left</div>
<label style="display:block">POWER ROUTING [%]</label>
<input type="range" min="0" max="100" step="10" value="40" aria-label="Power routing" style="width:100%">
<label style="display:block;margin:8px 0"><input type="checkbox" aria-label="Override alarms"> OVERRIDE ALARMS</label>
<select aria-label="Target door" style="width:100%;background:#06110a;color:#5cff8a;border:1px solid #1f6b3a;padding:6px;font-family:inherit"><option>BAY A — CARGO</option><option>BAY B — MEDICAL</option><option>BRIDGE</option></select>
<input type="text" aria-label="Passcode" placeholder="ENTER PASSCODE_" style="width:100%;margin-top:8px;background:#06110a;color:#5cff8a;border:1px solid #1f6b3a;padding:6px;font-family:inherit">
<div style="display:flex;gap:8px;margin-top:10px">
<button style="flex:1;padding:8px;background:#5cff8a;color:#06110a;border:0;font-family:inherit;font-weight:bold">[ EXECUTE ]</button>
<button style="flex:1;padding:8px;background:none;color:#5cff8a;border:1px solid #1f6b3a;font-family:inherit">[ ABORT ]</button>
</div></div>`,
    },
    phone: {
        name: 'Phone app',
        note: 'Clean light app screen. Fits texting, dating apps, banking, settings.',
        html: `<div style="color-scheme:light;accent-color:#2f6bff;max-width:340px;border-radius:24px;background:#ffffff;color:#1d1d22;font-family:system-ui,sans-serif;overflow:hidden;border:1px solid #e3e3ea">
<div style="padding:14px 16px;background:#f5f5f8;font-weight:600;border-bottom:1px solid #e3e3ea">📅 Book a table · Lumière</div>
<div style="padding:14px 16px">
<label style="display:block;font-size:13px;color:#6b6b78">Guests</label>
<input type="range" min="1" max="8" value="2" aria-label="Guests" style="width:100%">
<label style="display:block;font-size:13px;color:#6b6b78;margin-top:10px">Time</label>
<select aria-label="Time" style="width:100%;padding:9px;border-radius:10px;border:1px solid #d7d7e0;background:#fff;color:#1d1d22"><option>19:00</option><option>20:30</option><option>22:00</option></select>
<label style="display:flex;justify-content:space-between;align-items:center;margin:12px 0;font-size:14px">Window seat <input type="checkbox" aria-label="Window seat"></label>
<input type="text" aria-label="Note" placeholder="Note for the restaurant" style="width:100%;padding:9px;border-radius:10px;border:1px solid #d7d7e0">
<button style="width:100%;margin-top:12px;padding:12px;border:0;border-radius:12px;background:#2f6bff;color:#fff;font-weight:600">Reserve</button>
</div></div>`,
    },
    hud: {
        name: 'Game HUD',
        note: 'Stats and actions like an RPG. Fits combat, survival, adventures.',
        html: `<div style="accent-color:#ffcc66;max-width:360px;padding:14px;border-radius:12px;background:#15121f;color:#efe9ff;border:1px solid #3b3358;font-family:system-ui,sans-serif">
<div style="display:flex;justify-content:space-between;font-weight:700"><span>⚔️ Ambush on the ridge</span><span style="color:#ffcc66">Turn 3</span></div>
<div style="font-size:12px;margin:10px 0 3px">HP 34 / 50</div>
<div style="height:8px;background:#2a2440;border-radius:4px"><div style="width:68%;height:100%;background:#e5484d;border-radius:4px"></div></div>
<div style="font-size:12px;margin:8px 0 3px">Stamina 12 / 30</div>
<div style="height:8px;background:#2a2440;border-radius:4px"><div style="width:40%;height:100%;background:#3fae6a;border-radius:4px"></div></div>
<label style="display:block;font-size:13px;margin-top:12px">Effort</label>
<input type="range" min="1" max="3" value="2" aria-label="Effort" style="width:100%">
<select aria-label="Target" style="width:100%;margin-top:8px;padding:7px;border-radius:8px;background:#211c33;color:#efe9ff;border:1px solid #3b3358"><option>Bandit leader</option><option>Archer on the rocks</option></select>
<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px">
<button style="padding:10px;border-radius:10px;border:1px solid #e5484d;background:#2a1520;color:#ffb4b6;font-weight:600">🗡️ Strike</button>
<button style="padding:10px;border-radius:10px;border:1px solid #4a7dff;background:#152040;color:#b8ccff;font-weight:600">🛡️ Guard</button>
<button style="padding:10px;border-radius:10px;border:1px solid #3fae6a;background:#142a1e;color:#b5f0c9;font-weight:600">🧪 Potion</button>
<button style="padding:10px;border-radius:10px;border:1px solid #6f6982;background:#1d1a2a;color:#cfc8e0;font-weight:600">🏃 Flee</button>
</div></div>`,
    },
    aero: {
        name: 'Frutiger Aero',
        note: 'Glossy sky, water and bubbles, like mid-2000s tech. Fits resorts, gadgets, cheerful modern scenes.',
        html: `<div style="color-scheme:light;accent-color:#0a6fc2;position:relative;overflow:hidden;max-width:360px;padding:16px;border-radius:22px;background:linear-gradient(180deg,#e9f9ff 0%,#a9e3ff 38%,#55bdf2 100%);border:1px solid #ffffff;box-shadow:0 6px 18px rgba(0,90,160,.35),inset 0 1px 0 #fff;color:#06324f;font-family:'Segoe UI',Tahoma,system-ui,sans-serif">
<span style="position:absolute;right:18px;top:14px;width:46px;height:46px;border-radius:50%;background:radial-gradient(circle at 32% 28%,#fff 0 18%,rgba(255,255,255,.35) 32%,rgba(120,210,255,.15) 70%);border:1px solid rgba(255,255,255,.8)"></span>
<span style="position:absolute;right:62px;top:46px;width:20px;height:20px;border-radius:50%;background:radial-gradient(circle at 30% 30%,#fff 0 20%,rgba(255,255,255,.3) 40%,rgba(120,210,255,.1) 75%);border:1px solid rgba(255,255,255,.7)"></span>
<span style="position:absolute;left:-30px;bottom:-40px;width:220px;height:90px;border-radius:50%;background:radial-gradient(ellipse at 50% 30%,#b9f56a,#4fbf2c 60%,#2f8f1c);opacity:.55"></span>
<div style="position:relative">
<div style="font-size:12px;color:#0b5c8f">🌤️ Azure Lagoon Resort</div>
<div style="font-size:21px;font-weight:600;margin:2px 0 12px;text-shadow:0 1px 0 #fff">Plan your day</div>
<div style="background:rgba(255,255,255,.55);border:1px solid rgba(255,255,255,.9);border-radius:16px;padding:12px;box-shadow:inset 0 1px 0 #fff">
<label style="display:block;font-size:14px">Time in the water (hours)</label>
<input type="range" min="0" max="6" value="2" aria-label="Time in the water" style="width:100%">
<label style="display:block;font-size:14px;margin-top:8px">Lunch</label>
<select aria-label="Lunch" style="width:100%;padding:8px;border-radius:12px;border:1px solid #7cc8f0;background:linear-gradient(#ffffff,#e3f5ff);color:#06324f"><option>Beach grill</option><option>Smoothie bar</option><option>Room service</option></select>
<label style="display:flex;align-items:center;gap:8px;margin:10px 0 0;font-size:14px"><input type="checkbox" checked aria-label="Pack sunscreen"> Pack sunscreen</label>
</div>
<div style="display:flex;gap:8px;margin-top:12px">
<button style="flex:1;padding:10px;border-radius:999px;border:1px solid #0f7fc4;background:linear-gradient(180deg,#9be6ff 0%,#38b4f0 48%,#1691dc 52%,#3cb8f2 100%);color:#fff;font-weight:600;text-shadow:0 1px 1px rgba(0,60,120,.6);box-shadow:inset 0 1px 0 rgba(255,255,255,.9),0 2px 5px rgba(0,80,150,.35)">🏊 Swim</button>
<button style="flex:1;padding:10px;border-radius:999px;border:1px solid #3c9a1c;background:linear-gradient(180deg,#d6ff9a 0%,#86d943 48%,#5cbd22 52%,#82d640 100%);color:#fff;font-weight:600;text-shadow:0 1px 1px rgba(30,80,0,.6);box-shadow:inset 0 1px 0 rgba(255,255,255,.9),0 2px 5px rgba(40,110,0,.35)">🛶 Kayak</button>
<button style="flex:1;padding:10px;border-radius:999px;border:1px solid #9fb6c6;background:linear-gradient(180deg,#ffffff 0%,#eaf3f8 48%,#d5e4ee 52%,#eef6fb 100%);color:#06324f;font-weight:600;box-shadow:inset 0 1px 0 #fff,0 2px 5px rgba(0,60,110,.25)">💆 Spa</button>
</div></div></div>`,
    },
};
