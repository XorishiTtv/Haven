 'use strict';
const express=require('express');
const {getDb}=require('../database');
const memories=require('../xle/memberMemory');
module.exports=function({app,verifyToken,getChatActions}) {
 const router=express.Router();
 router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
 router.use(require('express-rate-limit')({windowMs:60000,max:20,standardHeaders:'draft-7',legacyHeaders:false}));
 router.use((req,res,next)=>{
  const header=req.headers.authorization || '';
  const user=header.startsWith('Bearer ')?verifyToken(header.slice(7)):null;
  if(!user || !Number.isSafeInteger(user.id) || user.id<1)return res.status(401).json({error:'Unauthorized'});
  try {
   const current=getDb().prepare('SELECT username,is_guest FROM users WHERE id=?').get(user.id);
   if(!current || current.username!==user.username || current.is_guest || getDb().prepare('SELECT 1 FROM bans WHERE user_id=?').get(user.id))return res.status(403).json({error:'Account unavailable'});
   req.xleMemberId=user.id;next();
  } catch {res.status(503).json({error:'Member memory unavailable'});}
 });
 router.get('/characters',(req,res)=>{
  try {
   const actions=getChatActions?.();if(!actions)return res.status(503).json({error:'Character service unavailable'});
   res.json(actions.memoryTargets(req.xleMemberId));
  } catch {res.status(503).json({error:'Character service unavailable'});}
 });
 router.post('/',express.json({limit:'8kb'}),(req,res)=>{
  try {
   const actions=getChatActions?.();if(!actions)return res.status(503).json({error:'Character service unavailable'});
   const result=memories.create(getDb(),req.xleMemberId,req.body,id=>actions.memoryTargets(req.xleMemberId).characters.some(c=>c.id===id));
   res.status(201).json(result);
  } catch(err) {
   const messages={
    'Invalid member note':[400,'Enter a note of 1–2000 characters and choose a character.'],
    'Character unavailable':[403,'Character unavailable or channel access changed.'],
    'Member memory permission required':[403,'Enable member-memory storage in your preferences before saving a note.'],
    'Member memory limit reached':[409,'This character already has 100 memories for your account. Delete an older record before adding another.']
   };
   const [status,message]=messages[err.message] || [503,'Unable to save your character note'];res.status(status).json({error:message});
  }
 });
 router.get('/preferences',(req,res)=>{
  try {res.json(require('../xle/memoryPolicy').read(getDb(),req.xleMemberId));}
  catch {res.status(503).json({error:'Memory preferences unavailable'});}
 });
 router.put('/preferences',express.json({limit:'1kb'}),(req,res)=>{
  try {res.json(require('../xle/memoryPolicy').save(getDb(),req.xleMemberId,req.body));}
  catch(err){res.status(err.message==='Invalid memory preferences'?400:503).json({error:'Unable to save memory preferences'});}
 });
 router.get('/',(req,res)=>{
  try {res.json(memories.list(getDb(),req.xleMemberId,req.query));}
  catch(err){res.status(err.message==='Invalid memory query'?400:503).json({error:'Unable to load your character memories'});}
 });
 router.delete('/:id',(req,res)=>{
  try {
   const deleted=memories.remove(getDb(),req.xleMemberId,req.params.id);
   res.status(deleted?200:404).json(deleted?{deleted:true}:{error:'Memory unavailable'});
  } catch(err){res.status(err.message==='Invalid memory query'?400:503).json({error:'Unable to delete your character memory'});}
 });
 app.use('/api/xle/member-memories',router);
};
