import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type Point={time:string;value:number};
export default function TrendChart({data}:{data:Point[]}){
  return <ResponsiveContainer width="100%" height="100%">
    <AreaChart data={data} margin={{top:12,right:14,left:-6,bottom:2}}>
      <defs>
        <linearGradient id="connectFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#4e7a3a" stopOpacity={0.24}/>
          <stop offset="100%" stopColor="#8fb86a" stopOpacity={0.02}/>
        </linearGradient>
      </defs>
      <CartesianGrid stroke="#e7dfd0" strokeDasharray="3 3" vertical={false}/>
      <XAxis dataKey="time" tickLine={false} axisLine={{stroke:'#e6dece'}} tick={{fill:'#6f6e66',fontSize:11,fontWeight:600}} dy={6}/>
      <YAxis width={42} domain={[60,100]} ticks={[60,70,80,90,100]} tickFormatter={v=>`${v}%`} tickLine={false} axisLine={false} tick={{fill:'#6f6e66',fontSize:11,fontWeight:600}}/>
      <ReferenceLine y={94} stroke="#9aa48f" strokeDasharray="4 4" label={{value:'Baseline 94%',position:'insideTopRight',fill:'#6f7566',fontSize:10,fontWeight:700}}/>
      <Tooltip
        formatter={(value)=>[`${value}%`,'Connectivity']}
        labelFormatter={(label)=>`Observation · ${label}`}
        contentStyle={{border:'1px solid #dfd6c5',borderRadius:10,background:'#fffdf8',boxShadow:'0 10px 24px rgba(30,33,36,.1)',fontSize:12,color:'#1e2124'}}
        itemStyle={{color:'#4e7a3a',fontWeight:700}}
        labelStyle={{color:'#77766f',fontSize:10,fontWeight:800,textTransform:'uppercase',letterSpacing:'0.5px',marginBottom:3}}
      />
      <Area type="monotone" dataKey="value" name="Connectivity" stroke="#4e7a3a" strokeWidth={2.5} fill="url(#connectFill)" dot={{r:3,fill:'#4e7a3a',stroke:'#fffdf8',strokeWidth:1.5}} activeDot={{r:5,fill:'#4e7a3a',stroke:'#fffdf8',strokeWidth:2}}/>
    </AreaChart>
  </ResponsiveContainer>;
}
