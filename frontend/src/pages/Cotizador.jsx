import { useEffect, useState } from 'react'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { apiFetch } from '../lib/api'

const fmt = n => isNaN(n) || !isFinite(n) ? '—' : '$' + Number(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function calcRow(r, margen, tc) {
  const piezas     = Number(r.piezas)   || 0
  const paquetes   = Number(r.paquetes) || 0
  const precio     = parseFloat(String(r.precio).replace(',', '.')) || 0
  const precioMXN  = r.divisa === 'USD' ? precio * tc : precio
  const totalUnidades = piezas * paquetes
  const costoUnit     = piezas > 0 ? precioMXN / piezas : 0
  const precioPublico = costoUnit * (1 + margen / 100)
  const gananciaTotal = (precioPublico - costoUnit) * totalUnidades
  const inversion     = precioMXN * paquetes
  return { totalUnidades, costoUnit, precioPublico, gananciaTotal, inversion }
}

function newRow(id) {
  return { id, nombre: '', piezas: '', paquetes: '', precio: '', divisa: 'MXN' }
}

const INPUT = `bg-[#0F0F13] border border-white/10 rounded-lg text-white text-xs
               font-montserrat placeholder-white/15 focus:outline-none focus:border-white/25
               text-center py-1.5 px-1.5 w-full`

export default function Cotizador() {
  const [margen,    setMargen]    = useState(100)
  const [tcRaw,     setTcRaw]     = useState('19.5')
  const [rows,      setRows]      = useState([newRow(1), newRow(2), newRow(3)])
  const [nextId,    setNextId]    = useState(4)
  const [descuento, setDescuento] = useState('')
  const [envio,     setEnvio]     = useState('')
  const [impuesto,  setImpuesto]  = useState('')
  const [taxPct,    setTaxPct]    = useState('')
  const [tcAuto,    setTcAuto]    = useState(false)
  const tc = parseFloat(tcRaw.replace(',', '.')) || 19.5

  useEffect(() => {
    fetch('https://open.er-api.com/v6/latest/USD')
      .then(r => r.json())
      .then(d => { if (d?.rates?.MXN) { setTcRaw(d.rates.MXN.toFixed(4)); setTcAuto(true) } })
      .catch(() => {})
  }, [])

  const [vincularRow,     setVincularRow]     = useState(null)
  const [squishies,       setSquishies]       = useState([])
  const [squishyId,       setSquishyId]       = useState('')
  const [squishySearch,   setSquishySearch]   = useState('')
  const [creatingNew,     setCreatingNew]     = useState(false)
  const [newNombre,       setNewNombre]       = useState('')
  const [newDescripcion,  setNewDescripcion]  = useState('')
  const [newPrecio,       setNewPrecio]       = useState('')
  const [saving,          setSaving]          = useState(false)

  function removeRow(id) { setRows(r => r.filter(x => x.id !== id)) }
  function update(id, field, value)   { setRows(r => r.map(x => x.id === id ? { ...x, [field]: value } : x)) }
  function addRow() { setRows(r => [...r, newRow(nextId)]); setNextId(n => n + 1) }

  function openVincular(rowCalc) {
    setVincularRow(rowCalc)
    setSquishyId('')
    setSquishySearch('')
    setCreatingNew(false)
    setNewNombre('')
    setNewDescripcion('')
    setNewPrecio(rowCalc.precioPublico.toFixed(2))
    apiFetch('/api/productos').then(r => r.json()).then(setSquishies)
  }

  async function confirmVincular() {
    if (!vincularRow) return
    setSaving(true)
    try {
      const round2 = n => Math.round(Number(n) * 100) / 100
      const precioFinal = round2(newPrecio || vincularRow.precioPublico)
      const costoFinal  = round2(vincularRow.costoUnit)
      if (creatingNew) {
        await apiFetch('/api/productos', {
          method: 'POST',
          body: JSON.stringify({
            nombre: newNombre.trim(),
            descripcion: newDescripcion.trim() || null,
            precio: precioFinal,
            costo: costoFinal,
            stock: vincularRow.totalUnidades || 0,
          }),
        })
      } else {
        if (!squishyId) return
        await apiFetch(`/api/productos/${squishyId}`, {
          method: 'PUT',
          body: JSON.stringify({ costo: costoFinal, precio: precioFinal }),
        })
      }
    } catch {}
    setSaving(false)
    setVincularRow(null)
  }

  // Paso 1: costo base sin ajustes
  const calcsBase     = rows.map(r => ({ ...r, ...calcRow(r, margen, tc) }))
  const subtotalProductos = calcsBase.reduce((s, r) => s + r.inversion, 0)

  const ajDescuento = Number(descuento) || 0
  const ajEnvio     = Number(envio)     || 0
  const ajImpuesto  = Number(impuesto)  || 0
  const ajTax       = subtotalProductos * ((Number(taxPct) || 0) / 100)
  const costoReal   = subtotalProductos - ajDescuento + ajEnvio + ajImpuesto + ajTax

  // Paso 2: repartir ajustes por peso de inversión → costo/precio reales por producto
  const ajusteNeto = ajEnvio + ajImpuesto + ajTax - ajDescuento
  const calcs = calcsBase.map(r => {
    if (subtotalProductos === 0 || r.inversion === 0) return r
    const share          = r.inversion / subtotalProductos
    const aEnvio         = share * ajEnvio
    const aImpuesto      = share * ajImpuesto
    const aTax           = share * ajTax
    const aDescuento     = share * ajDescuento
    const inversionReal  = r.inversion + share * ajusteNeto
    const costoRealUnit  = r.totalUnidades > 0 ? inversionReal / r.totalUnidades : 0
    const precioPublico  = costoRealUnit * (1 + margen / 100)
    const gananciaTotal  = (precioPublico - costoRealUnit) * r.totalUnidades
    return { ...r, inversionReal, aEnvio, aImpuesto, aTax, aDescuento, costoUnit: costoRealUnit, precioPublico, gananciaTotal }
  })

  const totalIngreso  = calcs.reduce((s, r) => s + r.precioPublico * r.totalUnidades, 0)
  const totalGanancia = totalIngreso - costoReal

  function parseCSVLine(line) {
    const result = []
    let cur = ''
    let inQ = false
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++ }
        else inQ = !inQ
      } else if (line[i] === ',' && !inQ) { result.push(cur); cur = '' }
      else cur += line[i]
    }
    result.push(cur)
    return result
  }

  function importCSV() {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.csv'
    input.onchange = e => {
      const file = e.target.files[0]
      if (!file) return
      const reader = new FileReader()
      reader.onload = ev => {
        let text = ev.target.result
        if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1)
        const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
        const imported = []
        let id = 1
        for (const line of lines.slice(1)) {
          const cols = parseCSVLine(line)
          if (!cols[0] || isNaN(Number(cols[0]))) break
          const [, nombre, piezas, paquetes, precio, divisa] = cols
          imported.push({ id: id++, nombre, piezas, paquetes, precio, divisa: divisa || 'MXN' })
        }
        // Restaurar ajustes del pedido
        for (const line of lines) {
          const cols = parseCSVLine(line)
          const label = cols[0] || ''
          const val   = parseFloat((cols[1] || '').replace(/[+\-$]/g, '')) || 0
          if (label === 'Descuento')        setDescuento(String(val))
          if (label === 'Envío')            setEnvio(String(val))
          if (label === 'Imp. importación') setImpuesto(String(val))
          if (label === 'Tax ventas %')     setTaxPct(String(val))
        }
        if (imported.length > 0) { setRows(imported); setNextId(id) }
      }
      reader.readAsText(file, 'utf-8')
    }
    input.click()
  }

  function exportCSV() {
    const header = ['#', 'Producto', 'Pzas/paq', 'Paquetes', 'Precio', 'Divisa', 'Costo/u (MXN)', 'P.público (MXN)', 'Ajuste (MXN)', 'Total (MXN)']
    const rows = calcs.filter(r => r.totalUnidades > 0).map((r, i) => {
      const ajuste = (r.aEnvio || 0) + (r.aImpuesto || 0) - (r.aDescuento || 0)
      return [
        i + 1, r.nombre || '—', r.piezas, r.paquetes, r.precio, r.divisa,
        r.costoUnit.toFixed(2), r.precioPublico.toFixed(2),
        ajusteNeto !== 0 ? ajuste.toFixed(2) : '0.00',
        (r.inversionReal ?? r.inversion).toFixed(2),
      ]
    })
    const ajustes = [
      [], ['AJUSTES'], ['Subtotal productos', subtotalProductos.toFixed(2)],
      ...(ajDescuento > 0 ? [['Descuento', `-${ajDescuento.toFixed(2)}`]] : []),
      ...(ajEnvio     > 0 ? [['Envío',     `+${ajEnvio.toFixed(2)}`]]     : []),
      ...(ajImpuesto  > 0 ? [['Imp. importación', `+${ajImpuesto.toFixed(2)}`]] : []),
      ...(ajTax       > 0 ? [['Tax ventas %', `${Number(taxPct).toFixed(3)}`]] : []),
      ['Costo real', costoReal.toFixed(2)],
      ['Ingreso esperado', totalIngreso.toFixed(2)],
      ['Ganancia bruta', totalGanancia.toFixed(2)],
      [`ROI`, costoReal > 0 ? `${((totalGanancia / costoReal) * 100).toFixed(1)}%` : '—'],
    ]
    const csv = [header, ...rows, ...ajustes]
      .map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `Cotizacion-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
  }

  function exportPDF() {
    const doc = new jsPDF({ orientation: 'landscape' })
    const fecha = new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(16)
    doc.text('COTIZADOR', 14, 16)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.text(`Margen: ${margen}%   TC USD→MXN: ${tc}   Fecha: ${fecha}`, 14, 23)

    const productRows = calcs.filter(r => r.totalUnidades > 0).map((r, i) => {
      const ajuste = (r.aEnvio || 0) + (r.aImpuesto || 0) - (r.aDescuento || 0)
      return [
        i + 1,
        r.nombre || '—',
        r.piezas,
        r.paquetes,
        `${r.precio} ${r.divisa}`,
        `$${r.costoUnit.toFixed(2)}`,
        `$${r.precioPublico.toFixed(2)}`,
        ajusteNeto !== 0 ? (ajuste !== 0 ? `$${ajuste.toFixed(2)}` : '—') : '—',
        `$${(r.inversionReal ?? r.inversion).toFixed(2)}`,
      ]
    })

    autoTable(doc, {
      startY: 28,
      head: [['#', 'Producto', 'Pzas/paq', 'Paquetes', 'Precio', 'Costo/u', 'P.público', 'Ajuste', 'Total']],
      body: productRows,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [30, 30, 40], textColor: 255 },
      alternateRowStyles: { fillColor: [245, 245, 250] },
    })

    const finalY = doc.lastAutoTable.finalY + 8
    const resumenRows = [
      ['Subtotal productos', `$${subtotalProductos.toFixed(2)}`],
      ...(ajDescuento > 0 ? [['Descuento', `- $${ajDescuento.toFixed(2)}`]] : []),
      ...(ajEnvio     > 0 ? [['Envío',     `+ $${ajEnvio.toFixed(2)}`]]     : []),
      ...(ajImpuesto  > 0 ? [['Imp. importación', `+ $${ajImpuesto.toFixed(2)}`]] : []),
      ...(ajTax       > 0 ? [['Tax ventas', `+ $${ajTax.toFixed(2)} (${Number(taxPct).toFixed(3)}%)`]] : []),
      ['Costo real', `$${costoReal.toFixed(2)}`],
      ['Ingreso esperado', `$${totalIngreso.toFixed(2)}`],
      ['Ganancia bruta', `$${totalGanancia.toFixed(2)}`],
      ['ROI', costoReal > 0 ? `${((totalGanancia / costoReal) * 100).toFixed(1)}%` : '—'],
    ]

    autoTable(doc, {
      startY: finalY,
      head: [['Resumen', 'Monto']],
      body: resumenRows,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [30, 30, 40], textColor: 255 },
      columnStyles: { 1: { halign: 'right' } },
      tableWidth: 80,
    })

    doc.save(`Cotizacion-${new Date().toISOString().slice(0, 10)}.pdf`)
  }

  return (
    <div>
      <div className="flex items-start justify-between mb-1 gap-3">
        <h1 className="font-anton text-white text-2xl tracking-widest">COTIZADOR</h1>
        <div className="flex gap-2 flex-shrink-0">
          <button onClick={importCSV}
            className="font-montserrat text-xs px-3 py-1.5 rounded-lg border border-white/10
                       text-white/30 hover:text-white/60 hover:border-white/25 transition-colors">
            ↑ Importar
          </button>
          <button onClick={exportCSV}
            className="font-montserrat text-xs px-3 py-1.5 rounded-lg border border-white/15
                       text-white/40 hover:text-white/70 hover:border-white/30 transition-colors">
            CSV
          </button>
          <button onClick={exportPDF}
            className="font-montserrat text-xs px-3 py-1.5 rounded-lg border border-pop-coral/40
                       text-pop-coral/70 hover:text-pop-coral hover:border-pop-coral/70 transition-colors">
            PDF
          </button>
        </div>
      </div>
      <p className="font-montserrat text-white/30 text-xs mb-4">Precio público = Costo × (1 + Margen%)</p>

      {/* Config bar */}
      <div className="bg-[#1A1A24] border border-[#2a2a35] rounded-xl px-4 py-2.5 mb-3
                      flex flex-wrap gap-3 items-center">
        <span className="font-montserrat text-white/30 text-xs">Margen</span>
        <div className="flex items-center gap-1">
          <input type="number" value={margen} min={0}
            onChange={e => setMargen(Number(e.target.value))}
            className="w-14 bg-[#0F0F13] border border-pop-coral/40 rounded-lg px-2 py-1.5
                       text-white text-sm font-montserrat text-center focus:outline-none focus:border-pop-coral/70" />
          <span className="font-anton text-pop-coral">%</span>
        </div>
        <div className="w-px h-4 bg-white/10" />
        <div>
          <span className="font-montserrat text-white/30 text-xs">USD → MXN</span>
          {tcAuto && (
            <span className="font-montserrat text-emerald-500/60 text-[9px] ml-1.5">● live</span>
          )}
        </div>
        <input type="text" inputMode="decimal" value={tcRaw}
          onChange={e => { setTcRaw(e.target.value); setTcAuto(false) }}
          className="w-20 bg-[#0F0F13] border border-white/10 rounded-lg px-2 py-1.5
                     text-white text-sm font-montserrat text-center focus:outline-none focus:border-white/30" />
      </div>

      {/* Productos */}
      <div className="bg-[#1A1A24] border border-[#2a2a35] rounded-xl overflow-hidden mb-3">

        {/* Column headers — desktop only */}
        <div className="hidden md:grid grid-cols-[1.5rem_minmax(10rem,1fr)_5rem_5rem_8rem_7rem_7rem_7rem_7rem_7rem_2rem]
                        gap-2 px-3 py-1.5 border-b border-white/5">
          {['#','Producto','Pzas/paq','Paquetes','Precio','Costo/u','P.Público/u','P.Público/paq','Ajuste','Costo Total',''].map((h, i) => (
            <span key={i} className="font-montserrat text-white/20 text-[10px] text-center first:text-left last:text-right">
              {h}
            </span>
          ))}
        </div>

        <div className="divide-y divide-white/5">
          {calcs.map((r, i) => {
            const hasData = r.totalUnidades > 0 && r.costoUnit > 0
            return (
              <div key={r.id} className="px-3 py-2.5">

                {/* Mobile layout */}
                <div className="md:hidden">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="font-montserrat text-white/20 text-[10px] w-4 flex-shrink-0">{i + 1}</span>
                    <input type="text" value={r.nombre} placeholder="Nombre del producto…"
                      onChange={e => update(r.id, 'nombre', e.target.value)}
                      className="flex-1 bg-[#0F0F13] border border-white/25 rounded-lg text-white/80 text-sm
                                 font-montserrat placeholder-white/20 focus:outline-none
                                 focus:border-white/50 py-1.5 px-2" />
                    {rows.length > 1 && (
                      <button onClick={() => removeRow(r.id)}
                        className="text-white/15 hover:text-red-400 transition-colors text-base leading-none flex-shrink-0">×</button>
                    )}
                  </div>
                  <div className="flex gap-1.5 items-center pl-6">
                    <div className="flex-1">
                      <p className="font-montserrat text-white/20 text-[9px] mb-0.5 text-center">Pzas/paq</p>
                      <input type="number" value={r.piezas} placeholder="24"
                        onChange={e => update(r.id, 'piezas', e.target.value)}
                        className={INPUT} />
                    </div>
                    <div className="flex-1">
                      <p className="font-montserrat text-white/20 text-[9px] mb-0.5 text-center">Paquetes</p>
                      <input type="number" value={r.paquetes} placeholder="1"
                        onChange={e => update(r.id, 'paquetes', e.target.value)}
                        className={INPUT} />
                    </div>
                    <div className="flex-[2]">
                      <p className="font-montserrat text-white/20 text-[9px] mb-0.5 text-center">Precio</p>
                      <div className="flex gap-1">
                        <input type="text" inputMode="decimal" value={r.precio} placeholder={r.divisa === 'USD' ? '5.00' : '177'}
                          onChange={e => update(r.id, 'precio', e.target.value)}
                          className={INPUT + ' flex-1 min-w-0'} />
                        <button
                          onClick={() => update(r.id, 'divisa', r.divisa === 'MXN' ? 'USD' : 'MXN')}
                          className={`px-1.5 py-1.5 rounded-lg text-[9px] font-montserrat font-bold border
                                      transition-colors flex-shrink-0
                                      ${r.divisa === 'USD'
                                        ? 'border-blue-500/40 bg-blue-500/10 text-blue-400'
                                        : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'}`}>
                          {r.divisa}
                        </button>
                      </div>
                    </div>
                  </div>
                  {hasData && (
                    <div className="pl-6 mt-1.5 flex gap-2.5 flex-wrap">
                      <Chip label={`${r.totalUnidades}u`} />
                      <Chip label={`Costo ${fmt(r.costoUnit)}`} />
                      <Chip label={`Público/u ${fmt(r.precioPublico)}`} rose />
                      {Number(r.piezas) > 1 && <Chip label={`Público/paq ${fmt(r.precioPublico * (Number(r.piezas) || 0))}`} rose />}
                      <Chip label={`Inv. ${fmt(r.inversionReal ?? r.inversion)}`} />
                      <Chip label={`+${fmt(r.gananciaTotal)}`} green />
                    </div>
                  )}
                  {hasData && ajusteNeto !== 0 && (
                    <div className="pl-6 mt-1 flex gap-3 flex-wrap">
                      {r.aEnvio     > 0 && <span className="font-montserrat text-white/25 text-[9px]">Flete +{fmt(r.aEnvio)}</span>}
                      {r.aImpuesto  > 0 && <span className="font-montserrat text-white/25 text-[9px]">Imp. +{fmt(r.aImpuesto)}</span>}
                      {r.aTax       > 0 && <span className="font-montserrat text-amber-400/40 text-[9px]">Tax +{fmt(r.aTax)}</span>}
                      {r.aDescuento > 0 && <span className="font-montserrat text-emerald-500/40 text-[9px]">Desc. −{fmt(r.aDescuento)}</span>}
                    </div>
                  )}
                  {hasData && (
                    <div className="pl-6 mt-1">
                      <button onClick={() => openVincular(r)}
                        className="font-montserrat text-[9px] text-white/20 hover:text-emerald-400/70
                                   border border-white/8 hover:border-emerald-500/30 rounded px-1.5 py-0.5 transition-colors">
                        ↗ vincular inventario
                      </button>
                    </div>
                  )}
                  {r.divisa === 'USD' && r.precio && (
                    <p className="font-montserrat text-white/20 text-[9px] pl-6 mt-1">
                      ≈ {fmt(Number(r.precio) * tc)} MXN por paquete
                    </p>
                  )}
                </div>

                {/* Desktop layout — table row */}
                <div className="hidden md:grid grid-cols-[1.5rem_minmax(10rem,1fr)_5rem_5rem_8rem_7rem_7rem_7rem_7rem_7rem_2rem]
                                gap-2 items-center">
                  <span className="font-montserrat text-white/20 text-[10px]">{i + 1}</span>
                  <input type="text" value={r.nombre} placeholder="Nombre…"
                    onChange={e => update(r.id, 'nombre', e.target.value)}
                    className="w-full bg-[#0F0F13] border border-white/25 rounded-lg text-white/80 text-xs
                               font-montserrat placeholder-white/20 focus:outline-none
                               focus:border-white/50 py-1.5 px-2" />
                  <input type="number" value={r.piezas} placeholder="24"
                    onChange={e => update(r.id, 'piezas', e.target.value)}
                    className={INPUT} />
                  <input type="number" value={r.paquetes} placeholder="1"
                    onChange={e => update(r.id, 'paquetes', e.target.value)}
                    className={INPUT} />
                  <div className="flex gap-1">
                    <input type="text" inputMode="decimal" value={r.precio} placeholder={r.divisa === 'USD' ? '5.00' : '177'}
                      onChange={e => update(r.id, 'precio', e.target.value)}
                      className={INPUT + ' flex-1 min-w-0'} />
                    <button
                      onClick={() => update(r.id, 'divisa', r.divisa === 'MXN' ? 'USD' : 'MXN')}
                      className={`px-1.5 rounded-lg text-[9px] font-montserrat font-bold border
                                  transition-colors flex-shrink-0
                                  ${r.divisa === 'USD'
                                    ? 'border-blue-500/40 bg-blue-500/10 text-blue-400'
                                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'}`}>
                      {r.divisa}
                    </button>
                  </div>
                  <span className="font-montserrat text-white/50 text-xs text-center">
                    {hasData ? fmt(r.costoUnit) : '—'}
                  </span>
                  <span className={`font-montserrat text-xs text-center font-semibold
                                    ${hasData ? 'text-pop-rose' : 'text-white/20'}`}>
                    {hasData ? fmt(r.precioPublico) : '—'}
                  </span>
                  {/* Columna P.Público/paq */}
                  <span className={`font-montserrat text-xs text-center font-semibold
                                    ${hasData ? 'text-pop-rose/70' : 'text-white/20'}`}>
                    {hasData ? fmt(r.precioPublico * (Number(r.piezas) || 0)) : '—'}
                  </span>
                  {/* Columna Ajuste: flete + imp absorbido */}
                  <div className="text-center">
                    {hasData && ajusteNeto !== 0 ? (
                      <div className="relative inline-flex items-center gap-1 group justify-center">
                        <span className="font-montserrat text-amber-400/70 text-xs">
                          {fmt((r.aEnvio || 0) + (r.aImpuesto || 0) - (r.aDescuento || 0))}
                        </span>
                        <span className="font-montserrat text-white/20 text-[9px] cursor-default select-none">ⓘ</span>
                        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5
                                        bg-[#12121a] border border-white/10 rounded-lg px-2.5 py-2
                                        opacity-0 group-hover:opacity-100 pointer-events-none
                                        transition-opacity duration-150 z-20 whitespace-nowrap text-left shadow-xl">
                          {r.aEnvio     > 0 && <p className="font-montserrat text-white/35 text-[10px]">Flete <span className="text-white/65 ml-1">{fmt(r.aEnvio)}</span></p>}
                          {r.aImpuesto  > 0 && <p className="font-montserrat text-white/35 text-[10px]">Imp. <span className="text-white/65 ml-1">{fmt(r.aImpuesto)}</span></p>}
                          {r.aTax       > 0 && <p className="font-montserrat text-white/35 text-[10px]">Tax <span className="text-amber-400/70 ml-1">{fmt(r.aTax)}</span></p>}
                          {r.aDescuento > 0 && <p className="font-montserrat text-white/35 text-[10px]">Desc. <span className="text-emerald-400/70 ml-1">−{fmt(r.aDescuento)}</span></p>}
                        </div>
                      </div>
                    ) : (
                      <span className="font-montserrat text-white/12 text-xs">—</span>
                    )}
                  </div>
                  {/* Columna Total: costo real con ajustes incluidos */}
                  <span className="font-montserrat text-white/50 text-xs text-center">
                    {hasData ? fmt(r.inversionReal ?? r.inversion) : '—'}
                  </span>
                  <div className="flex items-center justify-end gap-2">
                    {hasData && (
                      <button onClick={() => openVincular(r)}
                        className="font-montserrat text-[9px] text-white/20 hover:text-emerald-400/70
                                   border border-white/8 hover:border-emerald-500/30 rounded px-1.5 py-0.5 transition-colors">
                        ↗
                      </button>
                    )}
                    {rows.length > 1
                      ? <button onClick={() => removeRow(r.id)}
                          className="text-white/12 hover:text-red-400 transition-colors text-base leading-none">×</button>
                      : <span />
                    }
                  </div>
                </div>

              </div>
            )
          })}
        </div>

        <div className="px-3 py-2 border-t border-white/5">
          <button onClick={addRow}
            className="font-montserrat text-white/25 text-xs hover:text-white/45
                       transition-colors flex items-center gap-1">
            <span className="text-base leading-none">+</span> Agregar producto
          </button>
        </div>
      </div>

      {/* Ajustes + Resumen */}
      {subtotalProductos > 0 && (
        <div className="bg-[#1A1A24] border border-[#2a2a35] rounded-xl px-4 py-3">

          {/* Ajustes */}
          <p className="font-anton text-white/35 text-[10px] tracking-widest mb-2">AJUSTES DEL PEDIDO</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4">
            {[
              { label: '− Descuento', val: descuento, set: setDescuento, accent: 'focus:border-emerald-500/40' },
              { label: '+ Envío',     val: envio,     set: setEnvio,     accent: '' },
              { label: '+ Imp. imp.', val: impuesto,  set: setImpuesto,  accent: '' },
            ].map(({ label, val, set, accent }) => (
              <div key={label}>
                <label className="font-montserrat text-white/25 text-[10px] block mb-1">{label}</label>
                <input type="number" value={val} min={0} placeholder="0"
                  onChange={e => set(e.target.value)}
                  className={`w-full bg-[#0F0F13] border border-white/8 rounded-lg px-2 py-1.5
                              text-white text-xs font-montserrat placeholder-white/12
                              focus:outline-none ${accent || 'focus:border-white/25'} text-center`} />
              </div>
            ))}
            <div>
              <label className="font-montserrat text-white/25 text-[10px] block mb-1">+ % Tax ventas</label>
              <div className="flex items-center gap-1">
                <input type="number" value={taxPct} min={0} step={0.001} placeholder="8.25"
                  onChange={e => setTaxPct(e.target.value)}
                  className="flex-1 min-w-0 bg-[#0F0F13] border border-white/8 rounded-lg px-2 py-1.5
                             text-white text-xs font-montserrat placeholder-white/12
                             focus:outline-none focus:border-amber-500/40 text-center" />
                <span className="font-montserrat text-white/25 text-xs flex-shrink-0">%</span>
              </div>
              {ajTax > 0 && (
                <p className="font-montserrat text-amber-400/50 text-[9px] mt-0.5 text-center">= {fmt(ajTax)}</p>
              )}
            </div>
          </div>

          {/* Resumen */}
          <div className="border-t border-white/6 pt-3 space-y-1.5">
            <p className="font-anton text-white/35 text-[10px] tracking-widest mb-2">RESUMEN</p>
            <SRow label="Subtotal productos" value={fmt(subtotalProductos)} />
            {ajDescuento > 0 && <SRow label="Descuento" value={`− ${fmt(ajDescuento)}`} green />}
            {ajEnvio     > 0 && <SRow label="Envío"     value={`+ ${fmt(ajEnvio)}`} />}
            {ajImpuesto  > 0 && <SRow label="Imp. importación" value={`+ ${fmt(ajImpuesto)}`} />}
            {ajTax       > 0 && <SRow label={`Tax ventas (${Number(taxPct).toFixed(3)}%)`} value={`+ ${fmt(ajTax)}`} amber />}
            {(ajDescuento > 0 || ajEnvio > 0 || ajImpuesto > 0 || ajTax > 0) && (
              <div className="border-t border-white/6 pt-1.5">
                <SRow label="Costo real" value={fmt(costoReal)} bold />
              </div>
            )}
            <SRow label="Ingreso esperado" value={fmt(totalIngreso)} />
            <div className="border-t border-white/6 pt-1.5 flex justify-between items-center">
              <div>
                <p className="font-montserrat text-white/35 text-xs">Ganancia bruta</p>
                {costoReal > 0 && (
                  <p className="font-montserrat text-white/25 text-[10px]">
                    ROI {((totalGanancia / costoReal) * 100).toFixed(1)}%
                  </p>
                )}
              </div>
              <span className={`font-anton text-2xl ${totalGanancia >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                {fmt(totalGanancia)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Modal vincular con inventario */}
      {vincularRow && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end md:justify-center md:items-center bg-black/70 backdrop-blur-sm">
          <div className="absolute inset-0" onClick={() => setVincularRow(null)} />
          <div className="relative bg-[#1A1A24] border border-white/10
                          rounded-t-2xl md:rounded-2xl w-full md:max-w-sm
                          mb-14 md:mb-0 px-5 py-5">

            <div className="flex items-center justify-between mb-4">
              <h2 className="font-anton text-white text-base tracking-wider">VINCULAR INVENTARIO</h2>
              <button onClick={() => setVincularRow(null)} className="text-white/25 hover:text-white/60 transition-colors">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"
                     fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>

            {/* Info del producto */}
            <div className="bg-[#0F0F13] border border-white/6 rounded-lg px-3 py-2.5 mb-4">
              <div className="flex gap-4 flex-wrap items-center">
                <span className="font-montserrat text-white/50 text-xs font-medium">
                  {vincularRow.nombre || '—'}
                </span>
                <span className="font-montserrat text-white/25 text-xs">
                  Costo/u <span className="text-white/50">{fmt(vincularRow.costoUnit)}</span>
                </span>
              </div>
              <div className="flex items-center gap-2 mt-2">
                <label className="font-montserrat text-white/30 text-[10px] flex-shrink-0">Precio final</label>
                <input
                  type="number"
                  value={newPrecio}
                  onChange={e => setNewPrecio(e.target.value)}
                  className="flex-1 bg-[#1A1A24] border border-pop-rose/30 rounded-lg px-2 py-1
                             text-pop-rose text-sm font-montserrat text-center
                             focus:outline-none focus:border-pop-rose/60"
                />
              </div>
            </div>

            {!creatingNew ? (
              <>
                <div className="mb-1">
                  <label className="font-montserrat text-white/40 text-xs mb-1 block">Buscar producto del inventario</label>
                  <input
                    type="text"
                    value={squishySearch}
                    onChange={e => { setSquishySearch(e.target.value); setSquishyId('') }}
                    placeholder="Escribe para buscar…"
                    className="w-full bg-[#0F0F13] border border-white/10 rounded-lg px-3 py-2
                               text-white text-sm font-montserrat placeholder-white/20
                               focus:outline-none focus:border-emerald-500/40"
                  />
                </div>

                {/* Lista filtrada — solo aparece al buscar */}
                {squishySearch.trim() && (
                  <div className="max-h-44 overflow-y-auto border border-white/8 rounded-lg mb-1">
                    {squishies
                      .filter(s => s.nombre.toLowerCase().includes(squishySearch.toLowerCase()))
                      .map(s => (
                        <button key={s.id} onClick={() => { setSquishyId(String(s.id)); setSquishySearch(s.nombre) }}
                          className={`w-full text-left px-3 py-2.5 font-montserrat text-sm transition-colors
                                      border-b border-white/5 last:border-0
                                      ${squishyId === String(s.id)
                                        ? 'bg-emerald-500/10 text-emerald-300'
                                        : 'text-white/60 hover:bg-white/5'}`}>
                          {s.nombre}
                          {s.stock > 0 && <span className="text-white/25 text-xs ml-2">{s.stock} uds</span>}
                        </button>
                      ))
                    }
                    {squishies.filter(s => s.nombre.toLowerCase().includes(squishySearch.toLowerCase())).length === 0 && (
                      <p className="px-3 py-2.5 font-montserrat text-white/25 text-xs">Sin resultados para "{squishySearch}"</p>
                    )}
                  </div>
                )}

                {squishyId && (
                  <p className="font-montserrat text-emerald-400/60 text-[10px] mt-1 mb-1">
                    ✓ Se actualizará costo ({fmt(vincularRow.costoUnit)}) y precio ({fmt(vincularRow.precioPublico)})
                  </p>
                )}

                {/* Crear nuevo */}
                <button
                  onClick={() => { setCreatingNew(true); setNewNombre(vincularRow.nombre || squishySearch); setNewDescripcion('') }}
                  className="w-full border border-dashed border-white/15 hover:border-emerald-500/40
                             text-white/35 hover:text-emerald-400/70 font-montserrat text-xs
                             py-2 rounded-lg transition-colors flex items-center justify-center gap-1 mb-4">
                  <span className="text-sm leading-none">+</span> Crear nuevo producto
                </button>

                <div className="flex gap-2">
                  <button onClick={() => setVincularRow(null)}
                    className="flex-1 border border-white/10 text-white/40 font-montserrat text-sm py-2.5 rounded-xl">
                    Cancelar
                  </button>
                  <button onClick={confirmVincular} disabled={saving || !squishyId}
                    className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-montserrat font-bold
                               text-sm py-2.5 rounded-xl disabled:opacity-40 transition-colors">
                    {saving ? 'Actualizando…' : 'Actualizar inventario'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="mb-2">
                  <label className="font-montserrat text-white/40 text-xs mb-1 block">Nombre</label>
                  <input
                    type="text"
                    value={newNombre}
                    onChange={e => setNewNombre(e.target.value)}
                    placeholder="Squishy unicornio…"
                    autoFocus
                    className="w-full bg-[#0F0F13] border border-white/10 rounded-lg px-3 py-2.5
                               text-white text-sm font-montserrat placeholder-white/20
                               focus:outline-none focus:border-emerald-500/40"
                  />
                </div>
                <div className="mb-3">
                  <label className="font-montserrat text-white/40 text-xs mb-1 block">
                    Descripción <span className="text-white/20">(opcional)</span>
                  </label>
                  <input
                    type="text"
                    value={newDescripcion}
                    onChange={e => setNewDescripcion(e.target.value)}
                    placeholder="Pack de 24 pzas, colores surtidos…"
                    className="w-full bg-[#0F0F13] border border-white/10 rounded-lg px-3 py-2.5
                               text-white text-sm font-montserrat placeholder-white/20
                               focus:outline-none focus:border-emerald-500/40"
                  />
                </div>

                <div className="bg-[#0F0F13] border border-white/6 rounded-lg px-3 py-2 mb-4 flex gap-4 flex-wrap">
                  <span className="font-montserrat text-white/25 text-xs">Costo <span className="text-white/50">{fmt(vincularRow.costoUnit)}</span></span>
                  <span className="font-montserrat text-white/25 text-xs">Precio <span className="text-pop-rose">{fmt(Number(newPrecio) || vincularRow.precioPublico)}</span></span>
                  <span className="font-montserrat text-white/25 text-xs">Stock <span className="text-white/40">{vincularRow.totalUnidades || 0} uds</span></span>
                </div>

                <div className="flex gap-2">
                  <button onClick={() => setCreatingNew(false)}
                    className="flex-1 border border-white/10 text-white/40 font-montserrat text-sm py-2.5 rounded-xl">
                    ← Volver
                  </button>
                  <button onClick={confirmVincular} disabled={saving || !newNombre.trim()}
                    className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-montserrat font-bold
                               text-sm py-2.5 rounded-xl disabled:opacity-40 transition-colors">
                    {saving ? 'Creando…' : 'Crear producto'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Chip({ label, rose, green }) {
  return (
    <span className={`font-montserrat text-[10px] px-1.5 py-0.5 rounded-md
      ${rose  ? 'text-pop-rose bg-pop-rose/8'
      : green ? 'text-emerald-400 bg-emerald-400/8'
      :         'text-white/35 bg-white/4'}`}>
      {label}
    </span>
  )
}

function SRow({ label, value, green, amber, bold }) {
  return (
    <div className="flex justify-between items-center">
      <span className="font-montserrat text-white/35 text-xs">{label}</span>
      <span className={`font-montserrat text-sm font-semibold
        ${green ? 'text-emerald-400' : amber ? 'text-amber-400' : bold ? 'text-white' : 'text-white/55'}`}>
        {value}
      </span>
    </div>
  )
}
