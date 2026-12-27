import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type Point={time:string;value:number};
export default function TrendChart({data}:{data:Point[]}){
  return <ResponsiveContainer width="100%" height="100%"><AreaChart data={data} margin={{top:12,right:10,left:-24,bottom:0}}><defs><linearGradient id="connectFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#719a52" stopOpacity={.25}/><stop offset="100%" stopColor="#719a52" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#e7dfd0" vertical={false}/><XAxis dataKey="time" tickLine={false} axisLine={false} tick={{fill:'#8a877e',fontSize:11}}/><YAxis domain={[60,100]} tickLine={false} axisLine={false} tick={{fill:'#8a877e',fontSize:11}}/><Tooltip contentStyle={{border:'1px solid #e3dac8',borderRadius:8,background:'#fffdf8'}}/><Area type="monotone" dataKey="value" name="Connectivity" stroke="#6e964f" strokeWidth={2.5} fill="url(#connectFill)"/></AreaChart></ResponsiveContainer>
}
