import json,urllib.request,time,sys,uuid
B="https://produpos-identidad.domingoguerra688.workers.dev"
def req(m,p,d=None,tok=None):
    import subprocess
    cmd=["curl","-s","-m","25","-X",m,B+p,"-H","content-type: application/json"]
    if tok: cmd+=["-H","authorization: Bearer "+tok]
    if d is not None: cmd+=["--data",json.dumps(d)]
    out=subprocess.run(cmd,capture_output=True,text=True).stdout
    try: body=json.loads(out or "{}")
    except Exception: body={"raw":out[:200]}
    code=200 if body.get("ok") else (409 if body.get("codigo")=="correo_en_uso" else 410 if body.get("codigo","").startswith("invitacion") else 403 if body.get("codigo")=="solo_dueno" else 401 if body.get("codigo")=="sin_sesion" else 400)
    if body.get("raw") or body.get("codigo")=="interno": code=500
    return code,body
ok=[];fail=[]
def chk(n,c,extra=""):
    (ok if c else fail).append(n+(" | "+str(extra) if extra and not c else ""))

s=str(uuid.uuid4())[:8]
# 1 dueno
st,d1=req("POST","/auth/registro",{"nombre":"Domingo","email":f"dueno{s}@dgtech.do","clave":"claveSegura123","telefono":"8296469885"})
chk("1 registro de propietario",st==200 and bool(d1.get("token")),(st,d1))
T1=d1["token"]
# 2 negocio
st,d2=req("POST","/negocio",{"nombre":"Colmado La Esquina","rnc":"131234567","direccion":"SDE","horas_autorizacion":72},T1)
chk("2 registro de negocio",st==200 and d2.get("negocio_id"),st)
T1=d2.get("token",T1); NEG=d2["negocio_id"]
# 3 invitacion
st,i1=req("POST","/invitaciones",{"horas":48},T1); COD1=i1["invitacion"]["codigo"]
chk("3 invitacion de un solo uso",st==200 and len(COD1)==10,st)
# 4 cajero 1
st,c1=req("POST","/auth/registro",{"nombre":"Carmen","email":f"cajera1{s}@dgtech.do","clave":"claveCajera123","invitacion":COD1})
chk("4 cajero se registra con invitacion",st==200 and c1.get("negocio_id")==NEG,st)
T2=c1["token"]
# 5 reuso de invitacion
st,c1b=req("POST","/auth/registro",{"nombre":"Otro","email":f"otro{s}@dgtech.do","clave":"claveCajera123","invitacion":COD1})
chk("5 la invitacion NO se puede reusar",st==410,st)
# 6 cajero 2
st,i2=req("POST","/invitaciones",{},T1); COD2=i2["invitacion"]["codigo"]
st,c2=req("POST","/auth/registro",{"nombre":"Ramon","email":f"cajero2{s}@dgtech.do","clave":"claveCajero123","invitacion":COD2})
chk("6 segundo cajero independiente",st==200 and c2.get("negocio_id")==NEG,st)
T3=c2["token"]
# 7 dispositivos y permisos locales
st,v1=req("POST","/dispositivos/vincular",{"nombre":"Samsung A15","plataforma":"Android"},T2)
st,v2=req("POST","/dispositivos/vincular",{"nombre":"Tecno","plataforma":"Android"},T3)
chk("7 cada cajero vincula su dispositivo",st==200 and v2.get("permiso","").count(".")==1,st)
chk("7b permiso local con vencimiento",v2["expira"]>time.time()*1000, v2.get("expira"))
# 8 ventas simultaneas (offline -> sync)
ops1=[{"id":"V-C1-%d"%k,"tipo":"venta","total":100+k,"creado":int(time.time()*1000)} for k in range(3)]
ops2=[{"id":"V-C2-%d"%k,"tipo":"venta","total":200+k,"creado":int(time.time()*1000)} for k in range(3)]
st,s1=req("POST","/sync",{"operaciones":ops1},T2); st2,s2=req("POST","/sync",{"operaciones":ops2},T3)
chk("8 ventas simultaneas de dos cajeros",s1.get("guardadas")==3 and s2.get("guardadas")==3,(s1,s2))
# 9 idempotencia
st,s1b=req("POST","/sync",{"operaciones":ops1},T2)
chk("9 reintento NO duplica",s1b.get("guardadas")==0 and s1b.get("repetidas")==3,s1b)
# 10 aislamiento entre cajeros
st,vv=req("GET","/ventas",None,T2)
chk("10 cajero solo ve sus ventas",all(v["cuenta_id"]==c1["cuenta"]["id"] for v in vv["ventas"]),len(vv["ventas"]))
# 11 cajero no administra
st,x=req("GET","/cajeros",None,T2)
chk("11 cajero no accede a administracion",st==403,st)
# 12 dueno ve todo
st,vt=req("GET","/ventas",None,T1)
chk("12 dueno ve ventas de ambos",len(vt["ventas"])==6,len(vt["ventas"]))
st,lst=req("GET","/cajeros",None,T1)
chk("13 dueno ve 2 cajeros con dispositivos",len(lst["cajeros"])==2 and len(lst["cajeros"][0]["dispositivos"])==1,len(lst.get("cajeros")))
# 14 revocacion
st,r=req("POST",f"/cajeros/{c1['cuenta']['id']}/revocar",{},T1)
chk("14 propietario revoca cajero",st==200,st)
st,a1=req("GET","/autorizacion",None,T2)
chk("15 dispositivo revocado se entera (401 o revocado)",a1.get("revocado") is True or st==401,(st,a1))
st,s3=req("POST","/sync",{"operaciones":ops2[:1]},T2)
chk("16 cajero revocado no sincroniza",st==401,st)
st,a2=req("GET","/autorizacion",None,T3)
chk("17 el otro cajero sigue autorizado",a2.get("revocado") is False,a2)
st,s4=req("POST","/sync",{"operaciones":[{"id":"V-C2-X","tipo":"venta","total":999}]},T3)
chk("18 el otro cajero sigue vendiendo",s4.get("guardadas")==1,s4)
# 19 aislamiento entre negocios
st,d3=req("POST","/auth/registro",{"nombre":"Otro dueno","email":f"dueno2{s}@dgtech.do","clave":"claveSegura123"})
st,d4=req("POST","/negocio",{"nombre":"Otro negocio"},d3["token"])
st,v5=req("GET","/ventas",None,d4["token"])
chk("19 otro negocio no ve ventas ajenas",len(v5["ventas"])==0,len(v5["ventas"]))
# 20 sesion invalida
st,z=req("GET","/yo",None,"pk_inventado")
chk("20 token falso rechazado",st==401,st)
# 21 recuperacion
st,rec=req("POST","/auth/recuperar",{"email":f"dueno{s}@dgtech.do"})
st,rec2=req("POST","/auth/recuperar",{"email":"nadie@nada.do"})
chk("21 recuperacion no revela si existe",rec==rec2,(rec,rec2))

print("SUPERADAS %d/%d"%(len(ok),len(ok)+len(fail)))
for f in fail: print("  FALLA:",f)
print(json.dumps({"negocio":NEG,"cajeros":[c1["cuenta"]["id"],c2["cuenta"]["id"]]}))
