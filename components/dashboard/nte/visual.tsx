import React from 'react'
export function Badge({kind}:{kind:string}){
 const id=React.useId().replaceAll(':','')
 const evidence=kind==='evidence', service=kind==='personal'||kind==='service'
 const palette=evidence?['#ffe381','#e69b1e','#b55a06']:service?['#c5a7ff','#8c5aeb','#4e25a4']:['#ffb4ad','#ed666d','#a83449']
 const tag=(key:string)=>'url(#'+id+key+')'
 return <svg aria-hidden="true" className="nw-icon" viewBox="0 0 96 96">
  <defs>
   <linearGradient id={id+'t'} x1="0" y1="0" x2=".3" y2="1">{palette.map((c,i)=><stop key={c} offset={i/2} stopColor={c}/>)}</linearGradient>
   <linearGradient id={id+'p'} x1="0" y1=".1" x2=".65" y2="1"><stop stopColor="white"/><stop offset="1" stopColor="#bbc2d9"/></linearGradient>
   <linearGradient id={id+'g'} x1="0" x2="1" y1="0" y2=".85"><stop stopColor="#fff"/><stop offset=".52" stopColor="#aeb3bf"/><stop offset="1" stopColor="#515873"/></linearGradient>
  </defs>
  <g transform={service?'translate(1 0)':evidence?'rotate(-4 48 48)':'rotate(4 48 48)'}>
   {service?<path d="M9 41 44 14Q48 11 53 14L84 41V76H9Z" fill={tag('t')}/>:evidence?<path d="M9 75V24Q9 18 15 18H37L45 26H78Q84 26 84 32V75" fill={tag('t')}/>:<rect x="18" y="13" width="60" height="69" rx="7" fill={tag('t')} stroke={palette[0]}/>}
   <path d={evidence?'M15 32H30V20H76V71H15Z':service?'M21 60V15Q21 10 26 10H61L74 23V65Z':'M24 20H72V76H24Z'} fill={tag('p')} stroke="#fcfbff"/>
   {service?<path d="M60 10V24H74Z" fill="#a5abc3"/>:!evidence&&<path d="M32 25Q31 15 39 15H42A6 6 0 0 1 54 15H57Q64 15 64 25Z" fill={tag('g')} stroke="#737788"/>}
   {!evidence&&<path d={service?'M30 26H51M30 35H64M30 44H55':'M33 36H62M33 45H60M33 54H52M33 63H58'} stroke="#777990" strokeWidth="3" strokeLinecap="round"/>}
   {service&&<><path d="M9 40 47 61 84 40V74Q84 80 78 80H15Q9 80 9 74Z" fill={tag('t')} stroke={palette[0]}/><path d="M11 78 42 57Q47 53 52 57L81 78" stroke="#d6b7ff" fill={tag('t')}/></>}
   {evidence&&<path d="M8 76 14 40Q14 35 21 35H85L79 73Q78 79 72 79H13Z" fill={tag('t')} stroke="#ffe5a0" strokeWidth="2"/>}
  </g>
  {evidence?<g><path d="M67 68 84 84" stroke="#262c45" strokeWidth="10" strokeLinecap="round"/><circle cx="55" cy="56" r="19" fill="#ffcf60" fillOpacity=".68" stroke={tag('g')} strokeWidth="5"/><path d="M43 55Q45 45 57 44" stroke="white" strokeWidth="3" fill="none" strokeLinecap="round"/></g>:
   <g transform={service?'translate(70 68)':'translate(25 69)'}><circle r="17" fill={tag('t')} stroke={tag('p')} strokeWidth="2.8"/><path d="M0 -10V0L8 5" stroke="white" strokeWidth="2.7" strokeLinecap="round" fill="none"/>{[0,90,180,270].map(a=><circle key={a} cy="-13" r="1.2" transform={'rotate('+a+')'} fill="white"/>)}</g>}
 </svg>
}
export function Mark({kind}:{kind:string}){
 return <svg width="17" height="17" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={({cycle:'M3 5h18v16H3zM7 3v4M17 3v4M3 10h18M8 15l3 3 5-5',units:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',list:'M2 6l2 2 4-5M2 16l2 2 4-5M12 6h10M12 16h10',case:'M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l4 2',team:'M3 21v-2a7 6 0 0 1 14 0v2M6 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M17 4q5 3 0 7M19 15q3 2 3 6',bell:'M3 17q3-3 3-8a6 6 0 1 1 12 0q0 5 3 8zM10 21h4'} as Record<string,string>)[kind]}/></svg>
}
