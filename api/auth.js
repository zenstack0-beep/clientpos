'use strict';
const crypto = require('node:crypto');
const { db, describeDbError } = require('./_db');
const { json, session, setSession, clearSession, authorized } = require('./_http');
const { hash, verify } = require('./_password');
const { ensureMain, tenantId, license, tenantForRequest } = require('./_tenant');
const { licenseView } = require('./_license-view');
// Never send credentials or internal fields to the browser.
const publicUser = (u) => { const out = { ...u }; delete out._id; delete out.hash; delete out.tenantId; delete out.sessionVersion; return out; };
// The site logo and favicon are stored as data URIs (up to ~1.5 MB each). They used to be copied into every status
// reply. Now the reply carries a small versioned image URL that the browser caches; the version is built in the
// database from the stored size and tail, so the image itself is not read here.
const BRAND_FIELDS = { logo: 'siteLogo', favicon: 'siteFavicon' };
async function brandInfo(database) {
  const settings = database.collection('app_settings');
  try {
    const len = (f) => ({ $strLenBytes: { $ifNull: [`$${f}`, ''] } });
    const tail = (f) => ({ $substrBytes: [{ $ifNull: [`$${f}`, ''] }, { $max: [0, { $subtract: [len(f), 24] }] }, 24] });
    const [row] = await settings.aggregate([{ $match: { _id: 'global' } }, { $project: { _id: 0, logoLen: len('siteLogo'), favLen: len('siteFavicon'), logoTail: tail('siteLogo'), favTail: tail('siteFavicon') } }]).toArray();
    const url = (kind, n, t) => n ? `/api/auth?mode=brand&k=${kind}&v=${crypto.createHash('sha1').update(`${n}:${t}`).digest('hex').slice(0, 10)}` : '';
    return { logo: url('logo', row?.logoLen, row?.logoTail), favicon: url('favicon', row?.favLen, row?.favTail) };
  } catch (error) {
    // Safe fallback: previous behaviour (inline data URIs) if the aggregation is unavailable.
    console.error('Brand lookup fell back to inline images:', error.message);
    const row = (await settings.findOne({ _id: 'global' }, { projection: { _id: 0, siteLogo: 1, siteFavicon: 1 } })) || {};
    return { logo: row.siteLogo || '', favicon: row.siteFavicon || '' };
  }
}
async function sendBrandImage(database, req, res) {
  const params = new URL(req.url, 'https://pos.invalid').searchParams;
  const kind = params.get('k') === 'favicon' ? 'favicon' : 'logo', field = BRAND_FIELDS[kind];
  const row = await database.collection('app_settings').findOne({ _id: 'global' }, { projection: { _id: 0, [field]: 1 } });
  const match = /^data:(image\/(?:png|jpeg|webp|x-icon|vnd\.microsoft\.icon));base64,([a-z0-9+/=]+)$/i.exec(String(row?.[field] || ''));
  if (!match) { res.statusCode = 404; res.setHeader('Cache-Control', 'no-store'); return res.end(); }
  const body = Buffer.from(match[2], 'base64'), etag = `"${crypto.createHash('sha1').update(body).digest('hex').slice(0, 20)}"`;
  res.setHeader('Content-Type', match[1].toLowerCase());
  res.setHeader('ETag', etag);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  // A versioned URL (?v=) changes whenever the image changes, so it can be cached for a year.
  res.setHeader('Cache-Control', params.get('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=300, stale-while-revalidate=3600');
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end(); }
  res.statusCode = 200; res.setHeader('Content-Length', body.length); return res.end(body);
}
async function tenantSnapshot(database, tid) {
  const [state, userList] = await Promise.all([
    database.collection('pos_state').findOne({ _id: tid }),
    database.collection('users').find({ tenantId: tid }, { projection: { _id: 0, hash: 0, tenantId: 0 } }).toArray()
  ]);
  if (!state || !state.data || typeof state.data !== 'object' || Array.isArray(state.data)) return null;
  state.data.users = userList;
  return { data: state.data, revision: state.revision || 0 };
}
module.exports = async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  if (['POST','PUT','DELETE'].includes(req.method) && req.headers.origin) { try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res,403,{error:'Cross-origin request rejected'}); } catch { return json(res,403,{error:'Invalid request origin'}); } }
  const requestedMode = new URL(req.url,'https://pos.invalid').searchParams.get('mode');
  if (['register','handoff'].includes(requestedMode) || (req.method === 'GET' && requestedMode === 'slug')) return json(res,404,{error:'Route not found'});
  try {
    const fastAuthRead = req.method === 'POST' && ['login','logout'].includes(requestedMode);
    const database = await db({ fast: req.method === 'GET' || fastAuthRead }), users = database.collection('users');
    const hostTenant = await tenantForRequest(database);
    if (req.method === 'POST' && !['setup','login'].includes(requestedMode) && !authorized(req,res)) return;
    if (req.method === 'GET' && req.url.split('?')[0] === '/api/auth') {
      if (requestedMode === 'brand') return sendBrandImage(database, req, res);
      if (requestedMode === 'status') {
        const scope = 'main';
        await ensureMain(database);
        const [state, existing] = await Promise.all([
          database.collection('pos_state').findOne({_id:scope},{projection:{_id:1,'data.settings.business':1,'data.settings.tagline':1,'data.settings.accent':1}}),
          users.findOne({tenantId:scope},{projection:{_id:1}})
        ]);
        if (!state && !existing) return json(res,200,{setupRequired:true});
        const brandPromise = brandInfo(database); brandPromise.catch(() => {});
        const entitlement = await license(database,scope,hostTenant?._id===scope?hostTenant:null), publicSettings = state?.data?.settings||{};
        const [view, siteBrand] = await Promise.all([licenseView(database,scope,entitlement,{publicView:true}), brandPromise]);
        return json(res,200,{setupRequired:false,shop:{name:hostTenant?.name||publicSettings.business||'RetailPro',branding:{business:String(publicSettings.business||hostTenant?.name||'RetailPro').slice(0,120),tagline:String(publicSettings.tagline||'').slice(0,160),accent:/^#[0-9a-f]{6}$/i.test(publicSettings.accent||'')?publicSettings.accent:'#2563eb',logo:siteBrand.logo}},siteBranding:{favicon:siteBrand.favicon,logo:siteBrand.logo},license:view});
      }
      const s = session(req); if (!s) return json(res,200,{ authenticated:false });
      const tid = tenantId(s);
      if (tid !== 'main' || !hostTenant || hostTenant._id !== 'main') return json(res,200,{authenticated:false,user:null});
      await ensureMain(database);
      const fullUser = await users.findOne({ id:s.userId, tenantId:tid, active:true });
      const user = fullUser && (s.sessionVersion||0)===(fullUser.sessionVersion||0) ? publicUser(fullUser) : null;
      const entitlement = user ? await license(database, tid, hostTenant) : null;
      if (entitlement && ['suspended','cancelled','deleted'].includes(entitlement.state)) return json(res,200,{authenticated:false,user:null,license:{state:entitlement.state,message:'This shop account is suspended. Contact support.'}});
      return json(res,200,{ authenticated:!!user, user:user || null, ...(entitlement ? {license:await licenseView(database,tid,entitlement)} : {}) });
    }
    if (req.method !== 'POST') return json(res,405,{error:'Method not allowed'});
    const mode = new URL(req.url,'https://pos.invalid').searchParams.get('mode');
    if (mode === 'setup') {
      await ensureMain(database);
      if (await users.countDocuments({tenantId:'main'}) || await database.collection('pos_state').findOne({_id:'main'},{projection:{_id:1}})) return json(res,409,{error:'Live POS setup is already complete'});
      const { name, username, password, business, phone, address, currency } = req.body || {};
      const un = String(username || '').trim().toLowerCase();
      if (!name || !/^[a-z0-9._-]{3,40}$/.test(un) || String(password || '').length < 10 || !business) return json(res,400,{error:'Enter a business name, valid username, and password of at least 10 characters'});
      const owner = {id:crypto.randomUUID(),tenantId:'main',name:String(name).trim(),username:un,role:'owner',active:true};
      const hashValue = await hash(String(password));
      try { await users.insertOne({ ...owner, hash:hashValue, createdAt:new Date() }); } catch (error) { if (error.code === 11000) return json(res,409,{error:'Live POS setup is already complete'}); throw error; }
      const d = { v:1, settings:Object.fromEntries(Object.entries({ business, phone, address, currency }).map(([k,v])=>[k,String(v ?? '').trim().slice(0,200)]).filter(([,v])=>v)), categories:['Smartphones','Feature Phones','Tablets','Chargers','Charging Cables','Power Banks','Earphones','Headphones','Bluetooth Speakers','Phone Cases','Screen Protectors','Memory Cards','USB Drives','Smartwatches','Phone Parts','Repair Accessories','Other Accessories'], brands:['Apple','Samsung','Xiaomi','Huawei','Oppo','Vivo','Realme','Anker','JBL','Generic'], expCats:['Rent','Electricity','Internet','Salaries','Transport','Repairs','Packaging','Bank Charges','Marketing','Miscellaneous'], products:[], suppliers:[], customers:[], sales:[], returns:[], purchases:[], expenses:[], payments:[], moves:[], held:[], shifts:[], attendance:[], audit:[], quotations:[], quotationTemplates:[], users:[{...owner,hash:''}], counters:{sale:0,pur:0,ret:0,bar:0,sku:0,quote:0} };
      const init = await database.collection('pos_state').updateOne({ _id:'main' },{$setOnInsert:{ data:d, revision:0, updatedAt:new Date() }},{upsert:true});
      if (!init.upsertedCount) { await users.deleteOne({id:owner.id}); return json(res,409,{error:'Live POS setup is already complete'}); }
      await database.collection('tenants').updateOne({_id:'main'},{$setOnInsert:{name:String(business).trim(),slug:'main',status:'active',planSnapshot:{name:'Grandfathered',userLimit:100000,features:[]},graceDays:7,flags:{},createdAt:new Date(),updatedAt:new Date()}},{upsert:true});
      return json(res,201,{ok:true});
    }
    if (mode === 'login') {
      const { username, password } = req.body || {}, un = String(username || '').trim().toLowerCase();
      if (!hostTenant || hostTenant._id !== 'main') return json(res,404,{error:'POS setup is not complete'});
      if (hostTenant._id === 'main') await ensureMain(database);
      const user = await users.findOne({username:un,tenantId:hostTenant._id,active:true},{projection:{id:1,tenantId:1,name:1,username:1,role:1,active:1,hash:1,sessionVersion:1}});
      if (!user || !await verify(String(password || ''),user.hash)) return json(res,401,{error:'Invalid username or password'});
      const tid=user.tenantId || 'main';
      const [entitlement,snapshot] = await Promise.all([license(database,tid,hostTenant),tenantSnapshot(database,tid)]);
      if (['suspended','cancelled','deleted'].includes(entitlement.state)) return json(res,403,{error:'This shop account is suspended. Contact support.',code:'TENANT_SUSPENDED'});
      if (!snapshot) return json(res,404,{error:'Shop data is not initialized'});
      const [,billingView] = await Promise.all([
        database.collection('tenants').updateOne({_id:tid},{$set:{lastActiveAt:new Date()}}),
        licenseView(database,tid,entitlement)
      ]);
      setSession(res,user.id,tid,user.sessionVersion||0);
      return json(res,200,{ok:true,user:{id:user.id,name:user.name,username:user.username,role:user.role,active:true},license:billingView,data:snapshot.data,revision:snapshot.revision});
    }
    if (mode === 'staff') {
      const s = session(req);
      if (!s) return json(res,401,{error:'Please sign in again'});
      const tid = tenantId(s);
      if (tid !== 'main' || !hostTenant || hostTenant._id !== 'main') return json(res,403,{error:'Session does not belong to this POS',code:'SHOP_MISMATCH'});
      const actor = await users.findOne({id:s.userId,tenantId:tid,active:true});
      if (!actor || actor.role !== 'owner') return json(res,403,{error:'Only an active owner can manage staff accounts'});
      const { action, id, name, username, password, role, active } = req.body || {};
      if (action === 'create') {
        const un = String(username || '').trim().toLowerCase();
        if (!String(name || '').trim() || !/^[a-z0-9._-]{3,40}$/.test(un) || String(password || '').length < 10 || !['owner','manager','cashier'].includes(role)) return json(res,400,{error:'Enter a name, valid username, role, and password of at least 10 characters'});
        const ent = await license(database,tid);
        const limit = Number(ent.tenant?.planSnapshot?.userLimit || 5);
        if (await users.findOne({username:un,tenantId:tid})) return json(res,409,{error:'Username already exists in this shop'});
        let reservation = await database.collection('tenants').findOneAndUpdate({_id:tid,staffCount:{$lt:limit}},{$inc:{staffCount:1}},{returnDocument:'after'});
        if (!reservation) { const count=await users.countDocuments({tenantId:tid,active:true}); await database.collection('tenants').updateOne({_id:tid,staffCount:{$exists:false}},{$set:{staffCount:count}}); reservation=await database.collection('tenants').findOneAndUpdate({_id:tid,staffCount:{$lt:limit}},{$inc:{staffCount:1}},{returnDocument:'after'}); }
        if (!reservation) return json(res,409,{error:'This plan has reached its staff account limit',code:'USER_LIMIT'});
        const staff = {id:crypto.randomUUID(),tenantId:tid,name:String(name).trim(),username:un,role,active:true,hash:await hash(String(password)),createdAt:new Date()};
        try { await users.insertOne(staff); } catch (error) { await database.collection('tenants').updateOne({_id:tid},{$inc:{staffCount:-1}}); if (error.code === 11000) return json(res,409,{error:'Username already exists'}); throw error; }
        return json(res,201,{user:{id:staff.id,name:staff.name,username:staff.username,role:staff.role,active:true}});
      }
      const target = await users.findOne({id,tenantId:tid});
      if (!target) return json(res,404,{error:'Staff account not found'});
      if (action === 'reset-password') {
        if (String(password || '').length < 10) return json(res,400,{error:'Password must be at least 10 characters'});
        await users.updateOne({id,tenantId:tid},{$set:{hash:await hash(String(password)),updatedAt:new Date()},$inc:{sessionVersion:1}});
        return json(res,200,{ok:true});
      }
      if (action === 'set-active') {
        if (typeof active !== 'boolean') return json(res,400,{error:'Invalid account status'});
        if (target.active === active) return json(res,200,{ok:true});
        if (target.id === actor.id && !active) return json(res,409,{error:'You cannot disable your own account'});
        if (!target.active && active) { const entitlement=await license(database,tid),limit=Number(entitlement.tenant?.planSnapshot?.userLimit||5); let reserve=await database.collection('tenants').findOneAndUpdate({_id:tid,staffCount:{$lt:limit}},{$inc:{staffCount:1}},{returnDocument:'after'}); if(!reserve){const count=await users.countDocuments({tenantId:tid,active:true});await database.collection('tenants').updateOne({_id:tid,staffCount:{$exists:false}},{$set:{staffCount:count}});reserve=await database.collection('tenants').findOneAndUpdate({_id:tid,staffCount:{$lt:limit}},{$inc:{staffCount:1}},{returnDocument:'after'});} if(!reserve)return json(res,409,{error:'This plan has reached its staff account limit',code:'USER_LIMIT'}); }
        if (target.role === 'owner' && target.active && !active) {
          const owners=await users.countDocuments({tenantId:tid,role:'owner',active:true});
          if (owners < 2) return json(res,409,{error:'Keep at least one active owner'});
          const result=await users.updateOne({id,tenantId:tid,role:'owner',active:true},{$set:{active:false,updatedAt:new Date()},$inc:{sessionVersion:1}});
          if (!result.modifiedCount) return json(res,409,{error:'Keep at least one active owner'});
          await database.collection('tenants').updateOne({_id:tid},{$inc:{staffCount:-1}});
          return json(res,200,{ok:true});
        }
        const update={$set:{active,updatedAt:new Date()},$inc:{sessionVersion:1}}, changed=await users.updateOne({id,tenantId:tid,active:target.active},update);
        if (!changed.modifiedCount && active) await database.collection('tenants').updateOne({_id:tid},{$inc:{staffCount:-1}});
        if (!active && changed.modifiedCount) await database.collection('tenants').updateOne({_id:tid},{$inc:{staffCount:-1}});
        return json(res,200,{ok:true});
      }
      if (action === 'list') return json(res,200,{users:await users.find({tenantId:tid}, {projection:{_id:0,hash:0,tenantId:0}}).toArray()});
      return json(res,400,{error:'Invalid staff action'});
    }
    if (mode === 'logout') { clearSession(res); return json(res,200,{ok:true}); }
    return json(res,400,{error:'Invalid authentication action'});
  } catch (e) { const dbMessage = describeDbError(e); console.error('POS auth failure:',e.name,e.codeName||e.code||'',e.message); return json(res,e.statusCode || (dbMessage ? 503 : 500),{error:e.publicMessage || (e.message.includes('not configured') ? e.message : (dbMessage || 'Authentication service is temporarily unavailable'))}); }
};
