const rectangle=(left,top,right,bottom)=>[[left,top],[right,top],[right,bottom],[left,bottom]]
const room=(id,name,wing,polygon,edge,detail)=>({
  id,wing,polygon,type:'room',labels:[name],detail,entrance:{edge,at:.5},
})
const stair=(id,wing,stairKey,polygon,edge)=>({
  id,wing,stairKey,polygon,type:'stairs',labels:[],entrance:{edge,at:.5,open:true},
})
const passage=(width,...points)=>({width,points})
const cafeteria={
  id:'c-cafeteria',wing:'C1',type:'cafeteria',labels:['Cafeteria'],walkThrough:true,
  polygon:[[555,407],[713,406],[775,468],[773,631],[648,745],[494,758],[428,709],[428,548]],
}
const c5Barrier=[[490,771],[648,753]]
const eastC2=[1100,548], westC3=[555,323], eastC3=[713,323], southC4=[910,247]
const northC2=[946,468], southC2=[946,631], northC6=[383,546], eastC5=[648,927]
const upperCafe=[744,437], lowerCafe=[718,684.68]

// Facade openings marked on the sketch. Coordinates use the same outline as Floors 1–3.
export const groundExits=[
  ['c3-west','C3 west entrance','C3',westC3,19,19],
  ['c3-east','C3 east entrance','C3',eastC3,3,19],
  ['c4-south','C4 lab entrance','C4',southC4,2,21],
  ['c1-north','Cafeteria north entrance','C1',upperCafe,4,21],
  ['c1-south','Cafeteria south entrance','C1',lowerCafe,8,21],
  ['c2-north','C2 north entrance','C2',northC2,5,24],
  ['c2-east','C2 east entrance','C2',eastC2,6,24],
  ['c2-south','C2 south entrance','C2',southC2,7,24],
  ['c6-north','C6 north entrance','C6',northC6,17,24],
  ['c5-east','C5 east entrance','C5',eastC5,9,24],
].map(([key,name,building,point,edge,width])=>({
  id:`ground:${key}`,name,building,point,edge,width,area:'C',level:0,
  detail:'Building C · Ground floor · Outdoor access',entrance:true,spaceId:`ground:${key}`,
}))

export function groundPlan(outline) {
  return {
    level:0,exits:groundExits,openAreas:[outline],
    corridors:[
      passage(38,[634,145],[685,145],[910,145],[910,228],southC4),
      passage(36,[685,145],[685,323],[685,433],[631,476],[631,548],[631,628],[631,694],[690,694],lowerCafe),
      passage(28,westC3,[685,323],eastC3),
      passage(28,[685,433],[719,462],upperCafe),
      passage(30,[631,476],[626,407],[626,392]),
      passage(36,[601.75,584],[631,584]),
      passage(36,[631,548],[946,548],eastC2),
      passage(36,northC2,[946,548],southC2),
      passage(36,[631,628],[383,628],[184,628],[184,1027]),
      passage(36,northC6,[383,628]),
      passage(39,[548,927],[596,927],eastC5),
    ],
    walls:[{points:c5Barrier,width:4,kind:'restricted'}],
    spaces:[
      cafeteria,
      room('c4-iet-lab-2','IET Lab 2','C4',rectangle(814,148,887,247),1),
      room('c4-iet-lab-1','IET Lab 1','C4',rectangle(932,148,1100,247),3),
      stair('c4-ground-stairs','C4','C4',rectangle(886,95,944,138),2),
      {id:'c3-ground-lift',wing:'C3',type:'elevator',labels:[],polygon:rectangle(592,248,633,289),entrance:{edge:2,at:.5}},
      stair('c3-ground-stairs','C3','C3',rectangle(592,348,660,392),2),
      ...[[775,468,923,522],[969,468,1100,522],[774,570,923,631],[969,570,1100,631]]
        .map((box,i)=>({id:`c2-ground-${i+1}`,wing:'C2',type:'unmapped',labels:[],polygon:rectangle(...box)})),
      room('c7-ground-near-cafeteria','C7.02','C7',rectangle(268,671,346,712),0,'Near the cafeteria'),
      room('c7-ground-south','C7.02','C7',rectangle(105,1028,263,1097),0,'End of the C7 wing'),
      room('c5-ground-01','C5.01','C5',rectangle(548,849,648,903),2),
      room('c5-ground-02','C5.02','C5',rectangle(548,951,648,1007),0),
      stair('c5-ground-stairs','C5','C5-west',rectangle(505,901,548,953),1),
    ],
  }
}
