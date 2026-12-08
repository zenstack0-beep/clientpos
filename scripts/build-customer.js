'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),cfg=require(path.join(root,'product.config.json'));
if(!cfg.productId||!cfg.appId)throw new Error('Customer product identity missing');
const pub=path.join(root,'public');fs.rmSync(pub,{recursive:true,force:true});fs.mkdirSync(pub,{recursive:true});fs.cpSync(path.join(root,'renderer'),pub,{recursive:true,dereference:false});
const sec=require(path.join(root,'product-security')),src=path.join(root,'release-artifacts'),d=path.join(pub,'updates');fs.mkdirSync(d,{recursive:true});
if(fs.existsSync(path.join(src,'latest.json'))){const m=JSON.parse(fs.readFileSync(path.join(src,'latest.json'),'utf8'));sec.verifyManifest(m);fs.copyFileSync(path.join(src,'latest.json'),path.join(d,'latest.json'));if(fs.existsSync(path.join(src,'artifacts')))fs.cpSync(path.join(src,'artifacts'),path.join(d,'artifacts'),{recursive:true,dereference:false});}
if(fs.existsSync(path.join(src,'ui')))fs.cpSync(path.join(src,'ui'),path.join(d,'ui'),{recursive:true,dereference:false});
console.log('Built isolated public assets for '+cfg.productId);
