/**
 * El PDF del reporte mensual (carta). Diseño de la marca: azul esmalte, filete
 * de oro, Manrope para títulos y Archivo para el texto.
 */
import path from "path";
import { Circle, Document, Font, G, Line, Page, Path, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { ReportData } from "./data";
import { fmtMoneyShort } from "../money";
import { fmtInstant, fmtPeriod } from "../time";

const FONTS = path.join(process.cwd(), "assets", "fonts");
let fontsReady = false;
function registerFonts(): void {
  if (fontsReady) return;
  Font.register({ family: "Manrope", fonts: [
    { src: path.join(FONTS, "manrope-latin-600-normal.woff"), fontWeight: 600 },
    { src: path.join(FONTS, "manrope-latin-800-normal.woff"), fontWeight: 800 },
  ] });
  Font.register({ family: "Archivo", fonts: [
    { src: path.join(FONTS, "archivo-latin-400-normal.woff"), fontWeight: 400 },
    { src: path.join(FONTS, "archivo-latin-600-normal.woff"), fontWeight: 600 },
  ] });
  // Sin guiones al cortar palabras.
  Font.registerHyphenationCallback((word) => [word]);
  fontsReady = true;
}

const C = {
  ink: "#0f1b2e", soft: "#5a6b85", faint: "#8a98ad", line: "#e3e8ef", surface2: "#f5f7fb",
  brand: "#123b6b", gold: "#e4b62c", goldSoft: "#fef9e7", goldInk: "#7a5c0b", bar: "#2563b8", warn: "#b45309", ok: "#047857",
};

const s = StyleSheet.create({
  page: { paddingTop: 40, paddingBottom: 64, paddingHorizontal: 44, fontFamily: "Archivo", fontSize: 10, color: C.ink },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  brandRow: { flexDirection: "row", alignItems: "center" },
  brandName: { fontFamily: "Manrope", fontWeight: 800, fontSize: 17, color: C.brand, marginLeft: 9 },
  brandSub: { fontSize: 8.5, color: C.soft, marginLeft: 9, marginTop: 1 },
  kicker: { fontFamily: "Manrope", fontWeight: 600, fontSize: 8, letterSpacing: 1.2, color: C.goldInk, textTransform: "uppercase" },
  title: { fontFamily: "Manrope", fontWeight: 800, fontSize: 22, marginTop: 3 },
  client: { fontSize: 11, color: C.soft, marginTop: 2, textAlign: "right" },
  rule: { height: 2, backgroundColor: C.gold, marginTop: 18, marginBottom: 20, width: 56 },
  note: { fontSize: 8.5, color: C.soft, backgroundColor: C.surface2, borderRadius: 6, padding: 8, marginBottom: 14 },
  kpis: { flexDirection: "row", marginHorizontal: -5 },
  kpi: { flex: 1, marginHorizontal: 5, borderWidth: 1, borderColor: C.line, borderRadius: 8, padding: 11 },
  kpiLabel: { fontFamily: "Manrope", fontWeight: 600, fontSize: 7.5, letterSpacing: 0.8, color: C.soft, textTransform: "uppercase" },
  kpiValue: { fontFamily: "Manrope", fontWeight: 800, fontSize: 21, marginTop: 4 },
  kpiHint: { fontSize: 8, color: C.soft, marginTop: 2 },
  track: { height: 5, backgroundColor: C.line, borderRadius: 3, marginTop: 7 },
  h2: { fontFamily: "Manrope", fontWeight: 800, fontSize: 12, marginBottom: 8 },
  section: { marginTop: 22 },
  cols: { flexDirection: "row" },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 5.5, borderBottomWidth: 1, borderBottomColor: C.line },
  rowLabel: { color: C.soft },
  rowValue: { fontWeight: 600 },
  planBox: { borderWidth: 1, borderColor: C.gold, backgroundColor: C.goldSoft, borderRadius: 8, padding: 12 },
  footer: { position: "absolute", left: 44, right: 44, bottom: 26, fontSize: 7.5, color: C.faint, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 7, flexDirection: "row", justifyContent: "space-between" },
});

const n = (v: number) => v.toLocaleString("es-MX");
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const monthLabel = (p: string) => MESES[Number(p.slice(5, 7)) - 1];

function Logo({ size = 30 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Circle cx={32} cy={32} r={30} fill="#123b6b" />
      <Circle cx={32} cy={32} r={30} fill="none" stroke="#e4b62c" strokeWidth={3.5} />
      <G transform="translate(2.1, 2.1)"><Path d="M36.5 12 L20 35.5 h9.5 L26 52 l17.5-24 h-10.2 z" fill="#c4392b" /></G>
      <Path d="M36.5 12 L20 35.5 h9.5 L26 52 l17.5-24 h-10.2 z" fill="#f2ece0" />
    </Svg>
  );
}

/** Columnas de conversaciones por mes, con la línea de lo incluido en el plan. */
function HistoryChart({ data, included }: { data: ReportData["history"]; included: number | null }) {
  const W = 300, H = 128, top = 14, bottom = 18, left = 4;
  const plotH = H - top - bottom;
  const max = Math.max(1, included ?? 0, ...data.map((d) => d.conversations));
  const nice = Math.ceil(max / 10 ** Math.floor(Math.log10(max))) * 10 ** Math.floor(Math.log10(max));
  const slot = (W - left) / data.length;
  const bw = Math.min(26, slot * 0.55);
  const y = (v: number) => top + plotH - (v / nice) * plotH;
  return (
    <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      <Line x1={left} x2={W} y1={top + plotH} y2={top + plotH} stroke="#cbd5e1" strokeWidth={1} />
      {data.map((d, i) => {
        const x = left + slot * i + (slot - bw) / 2;
        const h = Math.max(0, top + plotH - y(d.conversations));
        const r = Math.min(3, h / 2, bw / 2);
        const yTop = top + plotH - h;
        const last = i === data.length - 1;
        return (
          <G key={d.period}>
            {h > 0 ? (
              <Path
                d={`M${x},${top + plotH} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + bw - r} Q${x + bw},${yTop} ${x + bw},${yTop + r} V${top + plotH} Z`}
                fill={last ? C.brand : C.bar}
                fillOpacity={last ? 1 : 0.55}
              />
            ) : null}
            {d.conversations > 0 ? (
              <Text x={x + bw / 2} y={yTop - 4} style={{ fontSize: 7, fontFamily: "Archivo", fontWeight: last ? 600 : 400 }} fill={C.ink} textAnchor="middle">{n(d.conversations)}</Text>
            ) : null}
            <Text x={x + bw / 2} y={H - 4} style={{ fontSize: 7, fontFamily: "Archivo" }} fill={C.soft} textAnchor="middle">{monthLabel(d.period)}</Text>
          </G>
        );
      })}
      {included ? (
        <G>
          <Line x1={left} x2={W} y1={y(included)} y2={y(included)} stroke={C.gold} strokeWidth={1} strokeDasharray="3 3" />
        </G>
      ) : null}
    </Svg>
  );
}

function Report({ d }: { d: ReportData }) {
  const u = d.usage;
  const pct = d.planConversations ? Math.min(100, Math.round((u.conversations / d.planConversations) * 100)) : null;
  const over = d.overage && d.overage.extra > 0 ? d.overage : null;
  const period = cap(fmtPeriod(d.period));
  const rows: [string, number][] = [
    ["Mensajes recibidos", u.messagesIn],
    ["Mensajes enviados por el asistente", u.messagesOut],
    ["Citas agendadas", u.appointmentsCreated],
    ["Citas reagendadas", u.appointmentsRescheduled],
    ["Citas canceladas", u.appointmentsCancelled],
    ["Pases a una persona del equipo", u.handoffs],
    ["Recordatorios y plantillas enviadas", u.templatesSent],
  ];
  return (
    <Document title={`Reporte ${period} · ${d.clientName}`} author={d.company.name} creator="Zyntell" producer="Zyntell" language="es-MX">
      <Page size="LETTER" style={s.page}>
        <View style={s.header}>
          <View>
            <View style={s.brandRow}>
              <Logo />
              <View>
                <Text style={s.brandName}>{d.company.name}</Text>
                <Text style={s.brandSub}>Asistentes de WhatsApp con IA</Text>
              </View>
            </View>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text style={s.kicker}>Reporte mensual</Text>
            <Text style={s.title}>{period}</Text>
            <Text style={s.client}>{d.clientName}</Text>
          </View>
        </View>
        <View style={s.rule} />

        {d.inProgress ? <Text style={s.note}>Mes en curso: cifras al {fmtInstant(d.generatedAt)}. El total final se cierra el último día del mes.</Text> : null}
        {!d.hasData ? <Text style={s.note}>Aún no hay registros del asistente para este mes.</Text> : null}

        <View style={s.kpis}>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Conversaciones</Text>
            <Text style={s.kpiValue}>{n(u.conversations)}</Text>
            <Text style={s.kpiHint}>{d.planConversations ? `de ${n(d.planConversations)} incluidas` : "en el mes"}</Text>
            {pct !== null ? (
              <View style={s.track}><View style={{ width: `${pct}%`, height: 5, borderRadius: 3, backgroundColor: over ? C.warn : C.brand }} /></View>
            ) : null}
          </View>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Citas agendadas</Text>
            <Text style={s.kpiValue}>{n(u.appointmentsCreated)}</Text>
            <Text style={s.kpiHint}>por el asistente</Text>
          </View>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Mensajes atendidos</Text>
            <Text style={s.kpiValue}>{n(u.messagesIn)}</Text>
            <Text style={s.kpiHint}>recibidos y respondidos</Text>
          </View>
          <View style={s.kpi}>
            <Text style={s.kpiLabel}>Pases a tu equipo</Text>
            <Text style={s.kpiValue}>{n(u.handoffs)}</Text>
            <Text style={s.kpiHint}>casos que pidieron persona</Text>
          </View>
        </View>

        <View style={[s.section, s.cols]}>
          <View style={{ flex: 1, marginRight: 22 }}>
            <Text style={s.h2}>Detalle del mes</Text>
            {rows.map(([label, v]) => (
              <View key={label} style={s.row}><Text style={s.rowLabel}>{label}</Text><Text style={s.rowValue}>{n(v)}</Text></View>
            ))}
          </View>
          <View style={{ width: 300 }}>
            <Text style={s.h2}>Conversaciones, últimos {d.history.length} meses</Text>
            <HistoryChart data={d.history} included={d.planConversations} />
            {d.planConversations ? (
              <View style={{ flexDirection: "row", alignItems: "center", marginTop: 4 }}>
                <View style={{ width: 14, borderTopWidth: 1, borderTopColor: C.gold, borderStyle: "dashed", marginRight: 5 }} />
                <Text style={{ fontSize: 7.5, color: C.soft }}>Incluidas en el plan ({n(d.planConversations)})</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={s.section} wrap={false}>
          <Text style={s.h2}>Tu plan</Text>
          <View style={s.planBox}>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ fontFamily: "Manrope", fontWeight: 800, fontSize: 12 }}>Plan {d.planName ?? "personalizado"}</Text>
              <Text style={{ fontWeight: 600 }}>{fmtMoneyShort(d.monthlyCents)} al mes</Text>
            </View>
            <Text style={{ marginTop: 4, color: C.soft }}>
              {[d.planConversations ? `${n(d.planConversations)} conversaciones al mes` : null, d.planAdjustments ? `${d.planAdjustments} ${d.planAdjustments === 1 ? "ajuste" : "ajustes"} al mes` : null, "soporte por WhatsApp"].filter(Boolean).join(" · ")}
            </Text>
            {over ? (
              <Text style={{ marginTop: 7, color: C.warn, fontWeight: 600 }}>
                Este mes se usaron {n(over.extra)} conversaciones más de las incluidas ({over.blocks} {over.blocks === 1 ? "bloque" : "bloques"} de {n(over.blockSize)}: {fmtMoneyShort(over.amountCents)}).
              </Text>
            ) : d.planConversations && d.hasData ? (
              <Text style={{ marginTop: 7, color: C.ok, fontWeight: 600 }}>Dentro de lo incluido en tu plan.</Text>
            ) : null}
          </View>
          <Text style={{ fontSize: 7.5, color: C.faint, marginTop: 8 }}>
            Una conversación cuenta los mensajes con un mismo contacto en 24 horas. Cifras registradas por tu asistente de WhatsApp; este reporte no incluye datos personales de tus pacientes.
          </Text>
        </View>

        <View style={s.footer} fixed>
          <Text>{d.company.name} · {[d.company.whatsapp ? `WhatsApp ${d.company.whatsapp}` : null, d.company.email].filter(Boolean).join(" · ")}</Text>
          <Text render={({ pageNumber, totalPages }) => `Generado el ${fmtInstant(d.generatedAt)} · ${pageNumber}/${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export async function renderReportPdf(d: ReportData): Promise<Buffer> {
  registerFonts();
  return renderToBuffer(<Report d={d} />);
}
