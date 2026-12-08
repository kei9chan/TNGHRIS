export const endpoint='/api/report-theft';
export const privacy:RequestInit={credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'};
export async function claimRequest<T>(code:string,fields:Record<string,unknown>):Promise<T> {
  const response=await fetch(endpoint,{...privacy,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,...fields})});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'The claim could not be opened. Please retry.');
  return data;
}
