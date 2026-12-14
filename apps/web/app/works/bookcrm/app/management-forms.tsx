"use client";

import { Button } from "@qingyu/ui";
import type { FormEvent } from "react";
import type { WorkspaceProps } from "./bookcrm-client";
import { bookCrmApi, taipeiDate, type Customer, type Service } from "./types";

type Values = Record<string,string|number|boolean|null>;
type Option = { value:string; label:string };
type Field = { key:string; label:string; type?:"text"|"number"|"time"|"date"|"email"|"checkbox"|"textarea"; options?:Option[]; optional?:boolean; min?:number; max?:number; step?:number };
const weekdays=["日","一","二","三","四","五","六"].map((label,index)=>({value:String(index),label:`星期${label}`}));
const branchField=(props:WorkspaceProps):Field=>({key:"branchId",label:"分店",options:props.snapshot.branches.map((item)=>({value:item.id,label:item.name}))});
const staffField=(props:WorkspaceProps):Field=>({key:"staffId",label:"人員",options:props.snapshot.staff.map((item)=>({value:item.id,label:item.display_name}))});
const serviceField=(props:WorkspaceProps):Field=>({key:"serviceId",label:"服務",options:props.snapshot.services.map((item)=>({value:item.id,label:item.name}))});

export function SaveForm(props:WorkspaceProps & {title:string;initial:Values;fields:Field[];path?:string;message?:string;transform?:(values:Values)=>Record<string,unknown>}) {
  const {title,initial,fields,path="configuration",message="已保存。",transform,organizationId,role,live,runAction,pending}=props;
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const values:Values={...initial};
    for(const field of fields) {
      if(field.type==="checkbox") values[field.key]=data.has(field.key);
      else if(field.type==="number" || field.key==="weekday") values[field.key]=Number(data.get(field.key));
      else values[field.key]=String(data.get(field.key)??"").trim();
      if(field.optional && values[field.key]==="") delete values[field.key];
    }
    void runAction(`save-${title}`,async()=>{
      await bookCrmApi(`organizations/${organizationId}/bookcrm/${path}`,role,live,{method:"POST",body:JSON.stringify(transform?transform(values):values)});
      return message;
    });
  }
  return <details className="bc-detail"><summary>{title}</summary><form onSubmit={submit}>
    <div className="bc-grid bc-stack" style={{marginTop:18}}>{fields.map((field)=>{
      const value=initial[field.key]??"";
      return <label className={field.type==="checkbox"?"bc-check":"bc-field"} key={field.key}>
        {field.type!=="checkbox"?field.label:null}
        {field.options?<select name={field.key} defaultValue={String(value)} required={!field.optional}><option value="">請選擇</option>{field.options.map((option)=><option key={option.value} value={option.value}>{option.label}</option>)}</select>
          :field.type==="textarea"?<textarea name={field.key} defaultValue={String(value)} maxLength={2000} required={!field.optional}/>
          :field.type==="checkbox"?<input name={field.key} defaultChecked={value===true} type="checkbox"/>
          :<input name={field.key} defaultValue={String(value)} type={field.type??"text"} min={field.min} max={field.max} step={field.step??(field.type==="number"?"any":undefined)} maxLength={500} required={!field.optional}/>}
        {field.type==="checkbox"?field.label:null}
      </label>;
    })}</div><div className="bc-actions"><Button className="bc-button" disabled={pending} type="submit">保存</Button></div>
  </form></details>;
}

export function CustomerManagement(props:WorkspaceProps & {customer:Customer}) {
  const {customer,snapshot}=props;
  const membership=snapshot.memberships.find((item)=>item.customer_id===customer.id && item.status==="active");
  return <>
    {props.role==="admin" && props.live ? <SaveForm {...props} title="連接顧客帳號" initial={{kind:"account_link",profileType:"customer",profileId:customer.id,userId:""}} fields={[{key:"userId",label:"已受邀加入店家的顧客帳號 ID"}]}/> : null}
    <SaveForm {...props} title="編輯顧客" initial={{kind:"customer",customerId:customer.id,name:customer.display_name,phone:customer.phone??"",email:customer.email??"",birthday:customer.birthday??"",tags:customer.tags.join("、"),returnAt:customer.suggested_return_at?taipeiDate(new Date(customer.suggested_return_at)):""}}
      fields={[{key:"name",label:"姓名"},{key:"phone",label:"電話"},{key:"email",label:"Email",type:"email",optional:true},{key:"birthday",label:"生日",type:"date",optional:true},{key:"tags",label:"標籤（用頓號分隔）",optional:true},{key:"returnAt",label:"建議回訪",type:"date",optional:true}]}
      transform={(values)=>({...values,email:values.email??"",birthday:values.birthday||null,tags:String(values.tags??"").split(/[、,]/).map((item)=>item.trim()).filter(Boolean),returnAt:values.returnAt?`${values.returnAt}T12:00:00+08:00`:null})}/>
    <SaveForm {...props} title="調整會員" path={`customers/${customer.id}/membership`} initial={{planId:membership?.plan_id??""}}
      fields={[{key:"planId",label:"會員等級",options:snapshot.membershipPlans.map((item)=>({value:item.id,label:item.name}))}]}/>
    <SaveForm {...props} title="加入套票" path={`customers/${customer.id}/packages`} initial={{packageId:""}} message="套票與購入紀錄已保存。此操作不代表已收款。"
      fields={[{key:"packageId",label:"套票",options:snapshot.packages.map((item)=>({value:item.id,label:item.name}))}]}/>
    <SaveForm {...props} title="調整點數" path={`customers/${customer.id}/points`} initial={{delta:100,reason:""}} fields={[{key:"delta",label:"增減點數",type:"number",min:-1000000,max:1000000,step:1},{key:"reason",label:"原因"}]}/>
    {snapshot.customerPackages.filter((item)=>item.customer_id===customer.id).map((owned)=><SaveForm {...props} key={owned.id} title={`調整套票・${snapshot.packages.find((item)=>item.id===owned.package_id)?.name??"套票"}`}
      initial={{kind:"package_adjustment",customerId:customer.id,customerPackageId:owned.id,serviceId:snapshot.packageItems.find((item)=>item.package_id===owned.package_id)?.service_id??"",delta:1,reason:""}}
      fields={[{key:"serviceId",label:"服務",options:snapshot.packageItems.filter((item)=>item.package_id===owned.package_id).map((item)=>({value:item.service_id,label:snapshot.services.find((service)=>service.id===item.service_id)?.name??"服務"}))},{key:"delta",label:"增減次數",type:"number",min:-1000,max:1000,step:1},{key:"reason",label:"原因"}]}/>)}
  </>;
}

export function ServiceEditor(props:WorkspaceProps & {service?:Service}) {
  const s=props.service;
  return <SaveForm {...props} title={s?"編輯服務":"新增服務"} initial={{kind:"service",...(s?{id:s.id}:{}),name:s?.name??"",description:s?.description??"",category:s?.category??"服務",price:Number(s?.price??1000),durationMinutes:s?.duration_minutes??60,bufferBeforeMinutes:s?.buffer_before_minutes??0,bufferAfterMinutes:s?.buffer_after_minutes??0,onlineBookable:s?.online_bookable??true,depositRequired:s?.deposit_required??false,depositType:s?.deposit_type??"fixed",depositValue:Number(s?.deposit_value??0),returnDays:s?.recommended_return_days??28,active:s?.active??true}}
    fields={[{key:"name",label:"名稱"},{key:"description",label:"說明",type:"textarea",optional:true},{key:"category",label:"分類"},{key:"price",label:"價格",type:"number",min:0},{key:"durationMinutes",label:"服務分鐘",type:"number",min:5,max:1440,step:1},{key:"bufferBeforeMinutes",label:"前置分鐘",type:"number",min:0,max:240,step:1},{key:"bufferAfterMinutes",label:"後置分鐘",type:"number",min:0,max:240,step:1},{key:"onlineBookable",label:"線上預約",type:"checkbox"},{key:"depositRequired",label:"需要訂金",type:"checkbox"},{key:"depositType",label:"訂金方式",options:[{value:"fixed",label:"固定金額"},{value:"percent",label:"百分比"}]},{key:"depositValue",label:"訂金金額／比例",type:"number",min:0},{key:"returnDays",label:"建議回訪天數",type:"number",min:1,max:730,step:1},{key:"active",label:"啟用",type:"checkbox"}]}
    transform={(values)=>({...values,description:values.description??""})} message="服務已保存。既有預約的價格快照保留。"/>;
}

export function TeamSettings(props:WorkspaceProps) {
  const {snapshot,role}=props;
  const branchId=snapshot.branches[0]?.id??"";
  const staffId=snapshot.staff[0]?.id??"";
  const scheduleFields:Field[]=[branchField(props),staffField(props),{key:"weekday",label:"星期",options:weekdays},{key:"startsAt",label:"開始",type:"time"},{key:"endsAt",label:"結束",type:"time"},{key:"active",label:"啟用",type:"checkbox"}];
  return <section className="bc-section"><h2>班表設定</h2>
    <SaveForm {...props} title="特殊班・休息・加班" path="exceptions" initial={{branchId,staffId,type:"special_shift",date:taipeiDate(),startsAt:"10:00",endsAt:"19:00",reason:""}}
      fields={[branchField(props),staffField(props),{key:"type",label:"安排",options:[{value:"special_shift",label:"當日特殊班"},{value:"break",label:"休息／臨時停班"},{value:"leave",label:"時段請假"},{value:"overtime",label:"加班"}]},{key:"date",label:"日期",type:"date"},{key:"startsAt",label:"開始",type:"time"},{key:"endsAt",label:"結束",type:"time"},{key:"reason",label:"原因"}]}
      transform={({date,...values})=>({...values,startsAt:`${date}T${values.startsAt}:00+08:00`,endsAt:`${date}T${values.endsAt}:00+08:00`})} message="安排已保存。請確認現有預約是否需要調整。"/>
    <SaveForm {...props} title="新增固定班" initial={{kind:"schedule",branchId,staffId,weekday:1,startsAt:"10:00",endsAt:"19:00",active:true}} fields={scheduleFields}/>
    <details className="bc-detail"><summary>編輯固定班</summary>{snapshot.schedules.map((item)=><SaveForm {...props} key={item.id} title={`${snapshot.staff.find((staff)=>staff.id===item.staff_id)?.display_name}・週${["日","一","二","三","四","五","六"][item.weekday]} ${item.starts_at.slice(0,5)}`}
      initial={{kind:"schedule",id:item.id,branchId:item.branch_id,staffId:item.staff_id,weekday:item.weekday,startsAt:item.starts_at.slice(0,5),endsAt:item.ends_at.slice(0,5),active:true}} fields={scheduleFields.slice(2)}/>)}</details>
    {role==="admin"?<>
      {props.live ? <SaveForm {...props} title="連接員工帳號" initial={{kind:"account_link",profileType:"staff",profileId:staffId,userId:""}} fields={[{key:"profileId",label:"員工",options:snapshot.staff.map((item)=>({value:item.id,label:item.display_name}))},{key:"userId",label:"已受邀加入店家的員工帳號 ID"}]}/> : null}
      <SaveForm {...props} title="新增人員" initial={{kind:"staff",branchId,name:"",title:"服務人員",active:true,userId:null}} fields={[branchField(props),{key:"name",label:"名字"},{key:"title",label:"職稱"},{key:"email",label:"Email",type:"email",optional:true},{key:"userId",label:"已加入店家的帳號 ID",optional:true},{key:"active",label:"啟用",type:"checkbox"}]} transform={(values)=>({...values,userId:values.userId||null})}/>
      <SaveForm {...props} title="人員可服務項目" initial={{kind:"capability",staffId,serviceId:snapshot.services[0]?.id??"",active:true,customPrice:null}} fields={[staffField(props),serviceField(props),{key:"active",label:"可提供這項服務",type:"checkbox"}]}/>
    </>:null}
    <p className="bc-quiet">調整班表不會自動取消已接受的預約；請先確認現有行程。</p>
  </section>;
}

export function MembershipSettings(props:WorkspaceProps) {
  return <>
    {props.role==="admin"?<SaveForm {...props} title="新增會員等級" initial={{kind:"membership_plan",name:"",level:3,discountPercent:0,pointsMultiplier:1,active:true}} fields={[{key:"name",label:"名稱"},{key:"level",label:"等級",type:"number",min:0,max:100,step:1},{key:"discountPercent",label:"折扣百分比",type:"number",min:0,max:100},{key:"pointsMultiplier",label:"點數倍率",type:"number",min:0,max:100},{key:"active",label:"啟用",type:"checkbox"}]}/>:null}
    <SaveForm {...props} title="新增套票" initial={{kind:"package",name:"",serviceId:props.snapshot.services[0]?.id??"",quantity:5,price:8500,validityDays:365,active:true}} fields={[{key:"name",label:"名稱"},serviceField(props),{key:"quantity",label:"次數",type:"number",min:1,max:1000,step:1},{key:"price",label:"價格",type:"number",min:0},{key:"validityDays",label:"有效天數",type:"number",min:1,max:3650,step:1},{key:"active",label:"啟用",type:"checkbox"}]}/>
  </>;
}

export function StoreSettings(props:WorkspaceProps) {
  const {snapshot,role}=props;
  const branchId=snapshot.branches[0]?.id??"";
  const branchFields:Field[]=[{key:"name",label:"分店名稱"},{key:"code",label:"代碼（英文大寫）"},{key:"address",label:"地址",optional:true},{key:"phone",label:"電話",optional:true},{key:"active",label:"啟用",type:"checkbox"}];
  return <section className="bc-section"><h2>店家設定</h2>
    {role==="admin"?<SaveForm {...props} title="品牌名稱" initial={{kind:"brand",name:snapshot.organization.name}} fields={[{key:"name",label:"品牌名稱"}]}/>:null}
    {role==="admin"?<>
      <SaveForm {...props} title="新增分店" initial={{kind:"branch",name:"",code:"",address:"",phone:"",active:true}} fields={branchFields}/>
      {snapshot.branches.map((branch)=><SaveForm {...props} key={branch.id} title={`編輯・${branch.name}`} initial={{kind:"branch",id:branch.id,name:branch.name,code:branch.code,address:branch.address??"",phone:branch.phone??"",active:branch.active}} fields={branchFields}/>)}
    </>:null}
    <SaveForm {...props} title="營業時間" initial={{kind:"hours",branchId,weekday:1,startsAt:"10:00",endsAt:"20:00",open:true}} fields={[branchField(props),{key:"weekday",label:"星期",options:weekdays},{key:"startsAt",label:"開門",type:"time"},{key:"endsAt",label:"結束",type:"time"},{key:"open",label:"當日營業",type:"checkbox"}]}/>
    {snapshot.policies.map((policy)=><SaveForm {...props} key={policy.branch_id} title={`預約規則・${snapshot.branches.find((item)=>item.id===policy.branch_id)?.name}`} initial={{kind:"policy",branchId:policy.branch_id,noticeMinutes:policy.minimum_notice_minutes,advanceDays:policy.maximum_advance_days,cancellationHours:policy.cancellation_hours,reminderHours:policy.reminder_hours,cancellationCopy:policy.cancellation_copy}} fields={[{key:"noticeMinutes",label:"至少提前分鐘",type:"number",min:0,max:43200,step:1},{key:"advanceDays",label:"可預約天數",type:"number",min:1,max:730,step:1},{key:"cancellationHours",label:"退款期限（小時前）",type:"number",min:0,max:720,step:1},{key:"reminderHours",label:"提醒時間（小時前）",type:"number",min:1,max:720,step:1},{key:"cancellationCopy",label:"取消規則",type:"textarea"}]}/>)}
    <SaveForm {...props} title="新增設備或空間" initial={{kind:"resource",branchId,name:"",resourceType:"equipment",active:true}} fields={[branchField(props),{key:"name",label:"名稱"},{key:"resourceType",label:"類型",options:[{value:"equipment",label:"設備"},{value:"room",label:"房間"},{value:"bed",label:"床位"},{value:"studio",label:"攝影棚"},{value:"classroom",label:"教室"},{value:"other",label:"其他"}]},{key:"active",label:"啟用",type:"checkbox"}]}/>
    <SaveForm {...props} title="服務需要的資源" initial={{kind:"resource_requirement",serviceId:snapshot.services[0]?.id??"",resourceId:snapshot.resources[0]?.id??"",required:true}} fields={[serviceField(props),{key:"resourceId",label:"資源",options:snapshot.resources.map((item)=>({value:item.id,label:`${item.name}・${snapshot.branches.find((branch)=>branch.id===item.branch_id)?.name}`}))},{key:"required",label:"必須同時保留",type:"checkbox"}]}/>
  </section>;
}
