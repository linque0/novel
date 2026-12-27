#!/usr/bin/env node
/**
 * Pure unit verification for electron/window-chrome.cjs and src/services/window-chrome.js
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import {
  DESKTOP_TITLEBAR_HEIGHT,
  usesOverlayTitlebar,
  resolveTitleBarSymbolColor
} from '../src/services/window-chrome.js'

const require = createRequire(import.meta.url)
const {
  TITLEBAR_HEIGHT,
  DEFAULT_SYMBOL_COLOR,
  normalizeOverlayPayload,
  overlayWindowOptions
} = require('../electron/window-chrome.cjs')

let passed = 0
function test(name, fn) {
  fn()
  passed++
  console.log(`  PASS: ${name}`)
}

console.log('[window-chrome-unit-verify] Running unit tests...')

test('main & renderer share identical 32px default titlebar height', () => {
  assert.equal(TITLEBAR_HEIGHT, 32)
  assert.equal(DESKTOP_TITLEBAR_HEIGHT, 32)
})

test('overlayWindowOptions enables transparent titleBarOverlay on win32 only', () => {
  const winOpts = overlayWindowOptions('win32')
  assert.equal(winOpts.titleBarStyle, 'hidden')
  assert.deepEqual(winOpts.titleBarOverlay, {
    color: '#00000000',
    symbolColor: DEFAULT_SYMBOL_COLOR,
    height: 32
  })
  assert.deepEqual(overlayWindowOptions('linux'), {})
  assert.deepEqual(overlayWindowOptions('darwin'), {})
})

test('normalizeOverlayPayload enforces transparent color and clamps height / sanitizes symbolColor', () => {
  assert.deepEqual(normalizeOverlayPayload({ color: '#ff0000', symbolColor: '#234752', height: 36 }), {
    color: '#00000000',
    symbolColor: '#234752',
    height: 36
  })
  assert.deepEqual(normalizeOverlayPayload({ symbolColor: 'rgb(1,2,3)', height: 999 }), {
    color: '#00000000',
    symbolColor: DEFAULT_SYMBOL_COLOR,
    height: 48
  })
  assert.deepEqual(normalizeOverlayPayload({ symbolColor: '#fff', height: 10 }), {
    color: '#00000000',
    symbolColor: '#fff',
    height: 24
  })
})

test('usesOverlayTitlebar excludes frameless settings / writing-analysis panels and non-Electron hosts', () => {
  assert.equal(usesOverlayTitlebar({ isElectron: true, hasOverlayTitlebar: true, panelType: '' }), true)
  assert.equal(usesOverlayTitlebar({ isElectron: true, hasOverlayTitlebar: true, panelType: 'chapter' }), true)
  assert.equal(usesOverlayTitlebar({ isElectron: true, hasOverlayTitlebar: true, panelType: 'outline' }), true)
  assert.equal(usesOverlayTitlebar({ isElectron: true, hasOverlayTitlebar: true, panelType: 'lore' }), true)
  assert.equal(usesOverlayTitlebar({ isElectron: true, hasOverlayTitlebar: true, panelType: 'settings' }), false)
  assert.equal(usesOverlayTitlebar({ isElectron: true, hasOverlayTitlebar: true, panelType: 'writing-analysis' }), false)
  assert.equal(usesOverlayTitlebar({ isElectron: false, hasOverlayTitlebar: true, panelType: '' }), false)
  assert.equal(usesOverlayTitlebar({ isElectron: true, hasOverlayTitlebar: false, panelType: '' }), false)
})

test('resolveTitleBarSymbolColor adapts cleanly across all skins, themes, and detached panels', () => {
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'dsh', theme: 'xuan', view: 'shelf' }), '#ede9f4')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'dsh', theme: 'night', view: 'work' }), '#ede9f4')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'dsh', theme: 'xuan', panelType: 'ai-presets' }), '#242530')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'dsh', theme: 'night', panelType: 'ai-presets' }), '#ede9f4')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'original', theme: 'xuan' }), '#2e251d')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'original', theme: 'parchment' }), '#2e251d')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'original', theme: 'night' }), '#e6dfd3')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'glaze', glazeLighting: 'day' }), '#234752')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'glaze', glazeLighting: 'dark' }), '#e6f0f2')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'crimson' }), '#f0e7d5')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'gravity' }), '#e3eceb')
  assert.equal(resolveTitleBarSymbolColor({ skinId: 'original', theme: 'xuan', statsAnalysisOpen: true }), '#ede9f4')
})

console.log(`[window-chrome-unit-verify] All ${passed} tests passed!`)
