// Прямые бои двух сетей: node match.js боёв файл1 файл2 (файлы лежат рядом)
const T=__dirname+'/',{Duel,netBrain,beats}=require(T+'duel'),{makePolicy,SIZE}=require(T+'net'),fs=require('fs');
const [n,a,b]=[+process.argv[2],process.argv[3],process.argv[4]];
const load=f=>{const w=Float64Array.from(JSON.parse(fs.readFileSync(T+f)).weights);return netBrain(w.subarray(SIZE),makePolicy(w.subarray(0,SIZE)))};const A=load(a),B=load(b),g=new Duel();
const kind=(name,start,slips)=>{let w=0,k=0,d=0;for(let i=0;i<n;i++){const s=i&1;g.reset(3e9+(i>>1),true);if(start===4)g.late();if(start===3)g.clash();if(slips)g.sloppy(1-s,.07);g.play(s?B:A,s?A:B);w+=beats(g,s);k+=g.heroes[s].kills;d+=g.heroes[s].deaths}
const p=w/n;console.log(`${a} против ${b}, ${name}: побед ${(100*p).toFixed(1)}% ±${(200*Math.sqrt(p*(1-p)/n)).toFixed(1)}, убийств/смертей на 100: ${(100*k/n).toFixed(0)}/${(100*d/n).toFixed(0)}`)};
kind('обычные',0,0);kind('поздние',4,0);kind('стычки',3,0);kind('соперник ошибается',0,1);
