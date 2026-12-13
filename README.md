# Finansų valdymo sistema

Internetinė aplikacija asmeninėms ir bendroms finansų erdvėms. Naudotojas vienoje vietoje įveda pajamas, paskirsto jas kelių erdvių biudžetams, registruoja išlaidas ir mato biudžeto planą bei realiai paskirtų lėšų likutį.

## Galimybės

- Registracija, prisijungimas ir atsijungimas; 15 minučių prieigos JWT ir atnaujinamas 30 dienų sesijos žetonas.
- Finansų erdvių, biudžetų, išlaidų ir bendrų pajamų kūrimas, peržiūra, keitimas bei šalinimas.
- Vienų pajamų paskirstymas keliems pasiekiamų erdvių biudžetams; nepaskirstyta suma lieka matoma.
- Bendros erdvės narystė, biudžeto santraukos, paieška ir filtrai.
- Trys sistemos rolės: `USER`, `AUDITOR` ir `ADMIN`. `AUDITOR` gali peržiūrėti visų erdvių finansinius duomenis, bet negali jų keisti. Erdvės `OWNER` ir `MEMBER` teisės tikrinamos atskirai.
- Prisitaikanti React sąsaja su mobiliu meniu, klaviatūra valdomais modalais ir SVG piktogramomis.

## Technologijos ir struktūra

| Dalis | Technologijos | Katalogas |
| --- | --- | --- |
| Naudotojo sąsaja | React, Vite, CSS, Lucide SVG | `apps/web` |
| REST API | Node.js, Express, TypeScript, Zod, JWT | `apps/api/src` |
| Duomenys | PostgreSQL, Prisma | `apps/api/prisma` |
| API aprašas | OpenAPI 3 | `openapi.yaml` |

Duomenų grandinė yra **finansų erdvė → biudžetas → išlaidų operacija**. Pajamos priklauso naudotojui ir su biudžetais siejamos paskirstymo įrašais.

## Paleidimas kompiuteryje

Reikia Node.js 22.16+ ir PostgreSQL. Sukurkite `apps/api/.env` pagal [pavyzdį](apps/api/.env.example). `JWT_SECRET` turi būti bent 32 simbolių. Pavyzdyje nėra tikrų prisijungimo duomenų.

```powershell
npm ci
npm --prefix apps/api run prisma:generate
cd apps/api
npx prisma migrate deploy
cd ../..
npm run dev:api
```

Kitame terminale paleiskite `npm run dev:web`. Sąsaja bus `http://localhost:5173`, API – `http://localhost:3001/api`. Vite kūrimo metu nukreipia `/api` užklausas į Express.

Produkciniam paleidimui:

```powershell
npm run build
npm start
```

Express pateikia REST API ir surinktą React sąsają tuo pačiu adresu. `/api/health` grąžina API veikimo būseną. Duomenų bazės užpildymo scenarijus `apps/api/prisma/seed.ts` **ištrina esamus duomenis**, todėl jis skirtas tik atskirai demonstracinei bazei.

## Prieigos teisės

Vieša registracija sukuria `USER`. Tik administratorius gali naudotojui priskirti arba panaikinti `AUDITOR` rolę naudotojų valdymo lange arba `PATCH /api/users/{id}/role` užklausa. Pakeitus rolę, ankstesni prieigos ir atnaujinimo žetonai atšaukiami; naudotojas prisijungia iš naujo. `ADMIN` paskyra nesukuriama viešos registracijos metu.

Sistemos rolė nereiškia nuosavybės teisės į konkretų objektą: biudžetus valdo erdvės savininkas, o narys gali taisyti savo sukurtą išlaidą. Auditorius gali skaityti visų erdvių biudžetus ir santraukas, tačiau `/api/incomes` jam grąžina tik jo paties pajamų įrašus. Teises tikrina API, todėl paslėpti mygtukai nėra vienintelė apsauga.

## Diegimas

`render.yaml` aprašo planuojamą vienos Render Node.js tarnybos ir PostgreSQL duomenų bazės diegimą. Jis įdiegia priklausomybes, sugeneruoja Prisma klientą, surenka sąsają ir pritaiko migracijas. Viešas adresas turi būti įrašytas čia po faktinio diegimo; vien konfigūracijos failas nereiškia, kad sistema jau pasiekiama internete.
