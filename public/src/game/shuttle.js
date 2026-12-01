// 羽球：外觀、飛行軌跡（物理在 ../physics.js）、落地與影子。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';
import * as Phys from '../physics.js';
import { clamp, mat, mesh, points, v } from './core.js';
import { _up } from './player.js';
import { aiLevel, trainingPrefs } from './prefs.js';
import { reachAt } from './tactics.js';

export const _q=new T.Quaternion(),_look=v();
export const SHUTTLE_VISUAL_SCALE={mobileLandscape:1.8,desktop:1.3};
export function shuttleGeometry(parent){
 const white=mat(0xfffcf1),belt=mat(0x294e5e);
 mesh(parent,new T.SphereGeometry(.0133,20,12,0,2*Math.PI,Math.PI/2,Math.PI/2),white);
 mesh(parent,new T.CylinderGeometry(.0133,.0133,.012,20),white,0,.006,0);
 mesh(parent,new T.CylinderGeometry(.0135,.0135,.003,20),belt,0,.009,0);
 // 羽軸從皮帶往裙口外張，左右羽片在軸線上形成一道摺痕。
 const verts=[],indices=[],rows=[[0,.001],[.45,.0015],[.58,.004],[.86,.0058],[1,.0004]];
 for(const [t,w] of rows){
  const y=.011+.064*t,r=.010+.022*t;
  verts.push(-w,y,r-.001,0,y,r+.0008,w,y,r-.001);
 }
 for(let j=0;j<rows.length-1;j++)for(let i=0;i<2;i++){const k=3*j+i;indices.push(k,k+1,k+3,k+1,k+4,k+3)}
 const blade=new T.BufferGeometry();blade.setIndex(indices);blade.setAttribute('position',new T.Float32BufferAttribute(verts,3));blade.computeVertexNormals();
 const feather=mat(0xfffdf7);feather.side=T.DoubleSide;
 const feathers=new T.InstancedMesh(blade,feather,16);
 for(let i=0;i<16;i++)feathers.setMatrixAt(i,new T.Matrix4().makeRotationY(i*Math.PI/8));
 parent.add(feathers);
 for(const h of [.041,.049]){
  const radius=.010+.022*(h-.011)/.064;
  mesh(parent,new T.TorusGeometry(radius,.00085,5,32),white,0,h,0).rotation.x=Math.PI/2;
 }
 const query=matchMedia('(pointer:coarse) and (orientation:landscape)');
 const resize=()=>parent.scale.setScalar(query.matches?SHUTTLE_VISUAL_SCALE.mobileLandscape:SHUTTLE_VISUAL_SCALE.desktop);
 resize();query.addEventListener('change',resize);
}
export class Shuttlecock{
 constructor(scene){
  this.model=new T.Group();scene.add(this.model);shuttleGeometry(this.model);this.model.visible=false;
  this.shadow=mesh(scene,new T.CircleGeometry(1,32),new T.MeshBasicMaterial({color:0x163531,transparent:true,depthWrite:false}));
  this.shadow.rotation.x=-Math.PI/2;this.shadow.visible=false;
  this.stem=mesh(scene,new T.CylinderGeometry(.02,.02,1,6,1,true),new T.MeshBasicMaterial({color:0xf1f6f4,transparent:true,opacity:.6,depthWrite:false}));this.stem.visible=false;
  this.bounce=[];this.after=0;this.turn={theta0:0,axis:v(1,0,0)};
 }
 launch(from,to,short,kind,player=null,airTarget=false,prefs=null,incoming=v(),noError=false){
  const start=from.clone(),aim=to.clone();
  const solved=Phys.solveLaunch(start.toArray(),aim.toArray(),kind,airTarget);
  let u=solved.u,w=solved.w;const dir=v(solved.dir[0],0,solved.dir[1]),time=solved.time;
  if(player){
   const offset=start.clone().sub(player.root.position);
   const stretch=Math.max(0,Math.hypot(offset.x,offset.z)-.65);
   u*=1-.12*stretch;u+=player.vel.dot(dir)*.35;
   w+=player.vel.z*player.side*.12;
   // 高、低擊球點與伸展程度影響出球，不再強行將偏差拉回目標。
   if(kind==='smash')w-=Math.max(0,2.28-start.y)*2.5;
   if(kind==='kill')w-=Math.max(0,1.9-start.y)*1.6;
  }
  // 接觸模型：拍面法向衝量，回彈係數近似 0.48；以實際入射速度計算出射。
  if(prefs&&!airTarget){const solvedV=dir.clone().multiplyScalar(u).setY(w);const nominal={clear:[27,43],drop:[13,18],kill:[12,-8],smash:[52,-6],save:[20,48]}[kind]||[25,35];const heading=Math.atan2(dir.x,-dir.z)+prefs.yaw;const pitch=nominal[1]*Math.PI/180+prefs.pitch;const manual=v(Math.sin(heading)*Math.cos(pitch),Math.sin(pitch),-Math.cos(heading)*Math.cos(pitch)).multiplyScalar(nominal[0]*prefs.power/.7);const desired=manual.lerp(solvedV,prefs.aim);const normal=desired.clone().sub(incoming).normalize();const restitution=.48;const offset=start.clone().sub(player.root.position);const reachPenalty=clamp((Math.hypot(offset.x,offset.z)-.60)*.25,0,.16);const wrongHand=!prefs.hand&&player.backhand!==(offset.x*player.side<-.08);const racketSpeed=(desired.dot(normal)+restitution*incoming.dot(normal))/(1+restitution);const effective=racketSpeed*(1-reachPenalty)*(wrongHand?.72:1);const impulse=Math.max(0,(1+restitution)*(effective-incoming.dot(normal)));const outgoing=incoming.clone().addScaledVector(normal,impulse);u=Math.hypot(outgoing.x,outgoing.z);w=outgoing.y;dir.set(outgoing.x,0,outgoing.z).normalize();this.contact={normal:normal.clone(),racketSpeed:effective,incoming:incoming.length(),outgoing:outgoing.length()};player.root.updateMatrixWorld(true);const worldQ=player.racket.getWorldQuaternion(new T.Quaternion()),shaft=v(0,1,0).applyQuaternion(worldQ),face=v(0,0,1).applyQuaternion(worldQ),projected=normal.clone().addScaledVector(shaft,-normal.dot(shaft));if(projected.lengthSq()>.001){projected.normalize();const angle=Math.atan2(shaft.dot(face.clone().cross(projected)),face.dot(projected));player.racket.rotateY(angle)}}
  const cap=Phys.SPEED_CAP[kind]||85;
  const factor=Math.min(1,cap/Math.hypot(u,w));u*=factor;w*=factor;
  // 擊球失誤：伸展、低點、跑動、騰空出拍都會放大出球偏差；落點輔助最多減半。偏差後由物理決定是否掛網或出界。
  this.errorScale=0;
  if(player&&!airTarget&&!noError){const off=start.clone().sub(player.root.position),assist=prefs?prefs.aim:player.isHuman?trainingPrefs().aim:player.side<0?aiLevel().assist:.3;
   this.errorScale=Phys.errorScale({stretch:Math.hypot(off.x,off.z)-.65,low:Phys.lowContact(kind,start.y),speed:player.vel.length(),airborne:player.jumpHeight()>.03||player.diving?.(),assist});
   const e=Phys.applyShotError({u,w,dir:[dir.x,dir.z]},kind,this.errorScale);u=e.u;w=e.w;dir.set(e.dir[0],0,e.dir[1]).normalize()}
  const result=Phys.simulate({start:start.toArray(),dir:[dir.x,dir.z],u,w,seconds:airTarget?time:8,record:true});
  this.points=[start,...result.path.map(p=>v(...p))];if(this.points.length<2)this.points.push(start.clone());this.fault=result.fault;this.netCord=result.cord;
  this.from=start;this.to=this.points.at(-1).clone();this.duration=(this.points.length-1)*Phys.STEP;
  this.bounce=result.landed?Phys.bouncePath(this.to.toArray(),result.vel).map(p=>v(p[0],p[1]+.03,p[2])):[];
  this.t=0;this.after=0;this.speedScale=1;this.launchSpeed=Math.hypot(u,w);
  // 翻轉：球頭原本沿入射方向（發球時朝下），擊球後由阻力力矩翻向新的飛行方向。
  const out=this.points[1].clone().sub(this.points[0]).normalize(),inDir=incoming.lengthSq()>1?incoming.clone().normalize():v(0,-1,0);
  const a=out.clone().negate(),b=inDir.clone().negate(),axis=a.clone().cross(b);
  if(axis.lengthSq()<1e-6)axis.set(-out.z,0,out.x);if(axis.lengthSq()<1e-6)axis.set(1,0,0);
  this.turn={theta0:a.angleTo(b),axis:axis.normalize()};
  this.model.visible=true;this.poseAt(this,0);
 }
 snapshot(){return {points:this.points,duration:this.duration,bounce:this.bounce,turn:this.turn,fault:this.fault,netCord:this.netCord,to:this.to}}
 // 依飛行時間 tau（物理秒）求位置；超過飛行時間則沿落地彈跳路徑。
 positionAt(rec,tau,out=v()){
  const pts=rec.points;
  if(tau<rec.duration){const n=Math.max(0,tau)/Phys.STEP,i=Math.min(Math.floor(n),pts.length-2);return out.lerpVectors(pts[i],pts[i+1],n-i)}
  const bp=rec.bounce;if(!bp?.length)return out.copy(pts.at(-1));
  const n=(tau-rec.duration)*120,i=Math.min(Math.floor(n),bp.length-2);if(i<0||bp.length<2)return out.copy(bp[0]);return out.lerpVectors(bp[i],bp[Math.min(i+1,bp.length-1)],Math.min(1,n-i));
 }
 poseAt(rec,tau){
  const m=this.model,pts=rec.points;this.positionAt(rec,tau,m.position);
  if(tau<rec.duration||!rec.bounce?.length){
   const k=Math.min(Math.floor(Math.max(0,Math.min(tau,rec.duration))/Phys.STEP),pts.length-2),vel=pts[k+1].clone().sub(pts[k]);
   if(vel.lengthSq()<1e-12)return;vel.normalize();
   const skirt=vel.clone().negate(),axis=rec.turn.axis.clone().addScaledVector(vel,-rec.turn.axis.dot(vel));
   if(axis.lengthSq()>1e-6)skirt.applyQuaternion(_q.setFromAxisAngle(axis.normalize(),Phys.turnoverAngle(rec.turn.theta0,tau)));
   m.quaternion.setFromUnitVectors(_up,skirt);this.landQ=m.quaternion.clone();
  }else{
   // 落地後倒向一側：球頭與羽毛邊緣同時著地，軸線略微朝上。
   const bp=rec.bounce,last=pts.at(-1),prev=pts.at(-2)||last,h=last.clone().sub(prev).setY(0);
   if(h.lengthSq()<1e-9)h.set(0,0,1);h.normalize();
   const lying=new T.Quaternion().setFromUnitVectors(_up,v(-h.x,.25,-h.z).normalize()),from=this.landQ||lying;
   m.quaternion.copy(from).slerp(lying,T.MathUtils.smoothstep(tau-rec.duration,0,.3));
  }
 }
 velocity(){if(!this.points||this.points.length<2)return v();const i=Math.min(this.points.length-2,Math.floor(this.t*(this.points.length-1)));return this.points[i+1].clone().sub(this.points[i]).multiplyScalar(240)}
 update(dt){
  if(this.t<1){const tau=this.t*this.duration+dt*this.speedScale;this.t=Math.min(1,tau/this.duration);if(this.t>=1)this.after+=tau-this.duration}
  else this.after+=dt*this.speedScale;
  this.poseAt(this,this.t*this.duration+(this.t>=1?this.after:0));
 }
 reachable(player){
  const p=this.model.position,q=player.root.position;
  return this.t>.025&&this.t<1&&reachAt(player,p,q,player.jumpHeight());
 }
}
// 術語依羽球教材：撲球＝網前把過網高球下壓（net kill）；吊球＝後場輕擊落到對方前場；放網＝網前輕擊回網前。
