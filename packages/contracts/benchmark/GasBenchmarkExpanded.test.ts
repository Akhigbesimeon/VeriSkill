/// <reference types="mocha" />
import { expect } from 'chai'
import { ethers, network } from 'hardhat'
import * as fs from 'fs'
import * as path from 'path'
import type { ContractTransactionReceipt, Log } from 'ethers'
import {
  VeriSkillCredential__factory,
  VeriSkillResolver__factory,
  ReferenceERC721__factory,
  PackedERC721__factory,
  OZStructERC721__factory,
  BytesBlobERC721__factory,
  PoorOrderPackedERC721__factory,
  EAS__factory,
  SchemaRegistry__factory,
} from '../typechain-types'

/**
 * FR02 — Phase A benchmark (expanded).
 *
 * Widens the gas measurement to six contracts and multiple transaction
 * patterns, so the FR02 claim is not resting on a single mint of a single
 * contract vs a single baseline. The panel asked for exactly this.
 *
 * Contracts exercised:
 *   1. ReferenceERC721        — naive baseline (6 unpacked slots, no EAS)
 *   2. OZStructERC721         — same six fields in ONE struct, full-width (no packing)
 *   3. BytesBlobERC721        — six fields abi.encode'd into bytes
 *   4. PoorOrderPackedERC721  — narrow types but packer-hostile order
 *   5. PackedERC721           — VSC storage layout, no EAS
 *   6. VeriSkillCredential    — production contract (packed + EAS)
 *
 * Scenarios (sections map to console.table rows):
 *   - first mint vs steady-state (third) mint
 *   - batches of 1 / 10 / 50 sequential mints (fresh deploy per batch)
 *   - mint to a new recipient vs an existing holder
 *   - lifecycle ops on VSC (updateLayer / suspend / unsuspend / revoke)
 *   - failing calls on VSC (unauthorised mint, soulbound transfer)
 *   - summary table: each contract vs ReferenceERC721 (steady-state)
 *
 * Results are written to gas-results-expanded.json next to this file's
 * package root for the dissertation appendix.
 */

const ISSUER_ROLE   = ethers.keccak256(ethers.toUtf8Bytes('ISSUER_ROLE'))
const UPDATER_ROLE  = ethers.keccak256(ethers.toUtf8Bytes('UPDATER_ROLE'))
const SCHEMA        = 'bytes32 skillId,bytes32 commitHash,uint8 layer,uint256 tokenId'

function makeSkillId(name: string): string {
  return ethers.keccak256(ethers.solidityPackedKeccak256(['string', 'string'], [name, '1']))
}

function makeCommitHash(seed: number): string {
  return ethers.keccak256(ethers.toUtf8Bytes(`commit-${seed}`))
}

async function gasOf(txPromise: Promise<any>): Promise<bigint> {
  const tx = await txPromise
  const receipt = (await tx.wait()) as ContractTransactionReceipt
  return receipt.gasUsed
}

function pct(numerator: bigint, denominator: bigint): string {
  if (denominator === 0n) return 'n/a'
  const bps = (numerator * 10_000n) / denominator
  const whole = bps / 100n
  const frac = bps % 100n
  const sign = numerator < 0n && whole === 0n ? '-' : ''
  return `${sign}${whole}.${(frac < 0n ? -frac : frac).toString().padStart(2, '0')}%`
}

async function deployVSCStack() {
  const [deployer, admin, issuer] = await ethers.getSigners()

  const registry = await new SchemaRegistry__factory(deployer).deploy()
  await registry.waitForDeployment()

  const eas = await new EAS__factory(deployer).deploy(await registry.getAddress())
  await eas.waitForDeployment()

  const resolver = await new VeriSkillResolver__factory(deployer).deploy(
    await eas.getAddress(),
    admin.address,
  )
  await resolver.waitForDeployment()

  const regTx = await registry.register(SCHEMA, await resolver.getAddress(), true)
  const regReceipt = await regTx.wait()
  const regLog = regReceipt!.logs.find((l: Log) => {
    try { return registry.interface.parseLog(l as any)?.name === 'Registered' } catch { return false }
  })
  const schemaUid: string = registry.interface.parseLog(regLog as any)!.args.uid

  const credential = await new VeriSkillCredential__factory(deployer).deploy(
    admin.address,
    await eas.getAddress(),
    schemaUid,
  )
  await credential.waitForDeployment()

  await resolver.connect(admin).setAttester(await credential.getAddress())
  await credential.connect(admin).grantRole(ISSUER_ROLE, issuer.address)
  await credential.connect(admin).grantRole(UPDATER_ROLE, admin.address)

  return { credential, issuer, admin }
}

// Uniform mint wrapper so the same loop can hit any of the six contracts.
// Each contract has a different mint signature (public mint vs mintCredential,
// and ReferenceERC721 takes uint256 layer while the rest take uint8), so we
// resolve the call per contract here. All return the new tokenId.
type MintFn = (to: string, skillId: string, commitHash: string, layer: number) => Promise<any>
type Target = {
  name: string
  mint: MintFn
  address: string
}

async function deployOne(kind: string): Promise<Target> {
  const [deployer, admin, issuer, dev] = await ethers.getSigners()
  switch (kind) {
    case 'ReferenceERC721': {
      const c = await new ReferenceERC721__factory(deployer).deploy()
      await c.waitForDeployment()
      return { name: kind, address: await c.getAddress(), mint: (to, s, h, l) => c.mint(to, s, h, l) }
    }
    case 'OZStructERC721': {
      const c = await new OZStructERC721__factory(deployer).deploy()
      await c.waitForDeployment()
      return { name: kind, address: await c.getAddress(), mint: (to, s, h, l) => c.mint(to, s, h, l) }
    }
    case 'BytesBlobERC721': {
      const c = await new BytesBlobERC721__factory(deployer).deploy()
      await c.waitForDeployment()
      return { name: kind, address: await c.getAddress(), mint: (to, s, h, l) => c.mint(to, s, h, l) }
    }
    case 'PoorOrderPackedERC721': {
      const c = await new PoorOrderPackedERC721__factory(deployer).deploy()
      await c.waitForDeployment()
      return { name: kind, address: await c.getAddress(), mint: (to, s, h, l) => c.mint(to, s, h, l) }
    }
    case 'PackedERC721': {
      const c = await new PackedERC721__factory(deployer).deploy()
      await c.waitForDeployment()
      return { name: kind, address: await c.getAddress(), mint: (to, s, h, l) => c.mint(to, s, h, l) }
    }
    case 'VeriSkillCredential': {
      const { credential, issuer: iss } = await deployVSCStack()
      return {
        name: kind,
        address: await credential.getAddress(),
        mint: (to, s, h, l) => credential.connect(iss).mintCredential(to, s, h, l),
      }
    }
    default: throw new Error(`unknown contract kind ${kind}`)
  }
}

const CONTRACTS = [
  'ReferenceERC721',
  'OZStructERC721',
  'BytesBlobERC721',
  'PoorOrderPackedERC721',
  'PackedERC721',
  'VeriSkillCredential',
] as const

describe('FR02 — Gas benchmark (expanded, 6 contracts × many scenarios)', () => {

  const results: Record<string, any> = {}

  after(() => {
    const outPath = path.resolve(__dirname, '..', 'gas-results-expanded.json')
    fs.writeFileSync(outPath, JSON.stringify(results, replacer, 2))
    // eslint-disable-next-line no-console
    console.log(`\n→ wrote ${outPath}`)
  })

  function replacer(_k: string, v: any) { return typeof v === 'bigint' ? v.toString() : v }

  it('A) first mint vs steady-state (third) mint', async function () {
    this.timeout(120_000)
    const [, , , dev] = await ethers.getSigners()
    const rows: Record<string, { first: string, steady: string, delta: string }> = {}

    for (const kind of CONTRACTS) {
      const t = await deployOne(kind)
      const gas: bigint[] = []
      for (let i = 0; i < 3; i++) {
        gas.push(await gasOf(t.mint(dev.address, makeSkillId(`${kind}-A-${i}`), makeCommitHash(i), 4)))
      }
      rows[kind] = {
        first:  gas[0].toString(),
        steady: gas[2].toString(),
        delta:  (gas[0] - gas[2]).toString(),
      }
    }
    // eslint-disable-next-line no-console
    console.log('\nA) First mint vs steady-state (third) mint — gas per tx:')
    console.table(rows)
    results.firstVsSteady = rows
  })

  it('B) batches of 1 / 10 / 50 sequential mints (fresh deploy each)', async function () {
    this.timeout(600_000)
    const [, , , dev] = await ethers.getSigners()
    const sizes = [1, 10, 50]
    const rows: Record<string, Record<string, { total: string, mean: string }>> = {}

    for (const kind of CONTRACTS) {
      rows[kind] = {}
      for (const n of sizes) {
        const t = await deployOne(kind)
        let total = 0n
        for (let i = 0; i < n; i++) {
          total += await gasOf(t.mint(dev.address, makeSkillId(`${kind}-B-${n}-${i}`), makeCommitHash(1000 * n + i), 4))
        }
        rows[kind][`batch_${n}`] = { total: total.toString(), mean: (total / BigInt(n)).toString() }
      }
    }
    // eslint-disable-next-line no-console
    console.log('\nB) Batches (fresh deploy per batch) — total / mean gas:')
    for (const [name, inner] of Object.entries(rows)) {
      // eslint-disable-next-line no-console
      console.log(`  ${name}`)
      console.table(inner)
    }
    results.batches = rows
  })

  it('C) mint to new recipient vs existing holder', async function () {
    this.timeout(120_000)
    const [, , , dev, otherA, otherB] = await ethers.getSigners()
    const rows: Record<string, { toExisting: string, toNew: string, delta: string }> = {}

    for (const kind of CONTRACTS) {
      const t = await deployOne(kind)

      // Warm up: one mint to `dev` so `dev` is an existing holder on this contract.
      await gasOf(t.mint(dev.address, makeSkillId(`${kind}-C-warm`), makeCommitHash(1), 4))

      const gasExisting = await gasOf(t.mint(dev.address,    makeSkillId(`${kind}-C-ex`),  makeCommitHash(2), 4))
      const gasNewA     = await gasOf(t.mint(otherA.address, makeSkillId(`${kind}-C-newA`), makeCommitHash(3), 4))
      // otherA is now a holder; otherB is still fresh — use otherB for the "new" row
      // to avoid polluting with whatever tiny warming the otherA write introduced.
      // (We report gasNewA because it is the true cold-recipient number against the
      //  existing-holder number.)
      void gasNewA
      const gasNew      = await gasOf(t.mint(otherB.address, makeSkillId(`${kind}-C-new`),  makeCommitHash(4), 4))

      rows[kind] = {
        toExisting: gasExisting.toString(),
        toNew:      gasNew.toString(),
        delta:      (gasNew - gasExisting).toString(),
      }
    }
    // eslint-disable-next-line no-console
    console.log('\nC) Mint to existing holder vs new recipient — gas:')
    console.table(rows)
    results.recipientWarmth = rows
  })

  it('D) VSC lifecycle: updateLayer / suspend / unsuspend / revoke', async function () {
    this.timeout(60_000)
    const { credential, issuer, admin } = await deployVSCStack()
    const [, , , dev] = await ethers.getSigners()

    // token 1 for update/suspend/unsuspend
    await credential.connect(issuer).mintCredential(dev.address, makeSkillId('D-1'), makeCommitHash(1), 4)
    const updateGas     = await gasOf(credential.connect(admin).updateLayer(1n, 5, makeCommitHash(2)))
    const suspendGas    = await gasOf(credential.connect(admin).suspendCredential(1n))
    const unsuspendGas  = await gasOf(credential.connect(admin).unsuspendCredential(1n))

    // fresh token 2 for revoke (so lifecycle above is not clobbered)
    await credential.connect(issuer).mintCredential(dev.address, makeSkillId('D-2'), makeCommitHash(99), 4)
    const revokeGas     = await gasOf(credential.connect(admin).revokeCredential(2n))

    const rows = {
      updateLayer:        { gas: updateGas.toString() },
      suspendCredential:  { gas: suspendGas.toString() },
      unsuspendCredential:{ gas: unsuspendGas.toString() },
      revokeCredential:   { gas: revokeGas.toString(),  note: 'includes eas.revoke' },
    }
    // eslint-disable-next-line no-console
    console.log('\nD) VSC lifecycle ops — gas:')
    console.table(rows)
    results.lifecycleVSC = rows
  })

  it('E) failing VSC calls: unauthorised mint + soulbound transfer (gas spent before revert)', async function () {
    this.timeout(60_000)
    const { credential, issuer } = await deployVSCStack()
    const [, , , dev, attacker] = await ethers.getSigners()

    // Seed a token so transferFrom has something to try to move.
    await credential.connect(issuer).mintCredential(dev.address, makeSkillId('E-seed'), makeCommitHash(1), 4)

    // Stop automine so we can send tx, mine, and read the receipt. Otherwise
    // ethers would reject the tx client-side (estimateGas) and we'd never
    // learn the on-chain gas burn of the revert path.
    await network.provider.send('evm_setAutomine', [false])
    try {
      // 1) Unauthorised mint: `attacker` has no ISSUER_ROLE.
      const txA = await credential
        .connect(attacker)
        .mintCredential.populateTransaction(attacker.address, makeSkillId('E-unauth'), makeCommitHash(2), 4)
      const sentA = await attacker.sendTransaction({ ...txA, gasLimit: 500_000 })

      // 2) Soulbound transfer: `dev` owns tokenId 1; try to transferFrom to attacker.
      const txB = await credential
        .connect(dev)
        .transferFrom.populateTransaction(dev.address, attacker.address, 1n)
      const sentB = await dev.sendTransaction({ ...txB, gasLimit: 500_000 })

      await network.provider.send('evm_mine', [])

      const rA = await ethers.provider.getTransactionReceipt(sentA.hash)
      const rB = await ethers.provider.getTransactionReceipt(sentB.hash)

      expect(rA?.status).to.equal(0)
      expect(rB?.status).to.equal(0)

      const rows = {
        unauthorisedMint: { gas: rA!.gasUsed.toString(), status: rA!.status },
        soulboundTransfer:{ gas: rB!.gasUsed.toString(), status: rB!.status },
      }
      // eslint-disable-next-line no-console
      console.log('\nE) Failing VSC calls — gas (status=0 means reverted):')
      console.table(rows)
      results.failingVSC = rows
    } finally {
      await network.provider.send('evm_setAutomine', [true])
    }
  })

  it('F) summary vs naive ReferenceERC721 baseline (steady-state mint)', async function () {
    this.timeout(120_000)
    const [, , , dev] = await ethers.getSigners()

    // Steady-state = 3rd mint on a fresh deployment.
    const measured: Record<string, bigint> = {}
    for (const kind of CONTRACTS) {
      const t = await deployOne(kind)
      let last = 0n
      for (let i = 0; i < 3; i++) {
        last = await gasOf(t.mint(dev.address, makeSkillId(`${kind}-F-${i}`), makeCommitHash(5000 + i), 4))
      }
      measured[kind] = last
    }

    const baseline = measured['ReferenceERC721']
    const rows: Record<string, { steady: string, deltaVsRef: string, pctVsRef: string }> = {}
    for (const kind of CONTRACTS) {
      const g = measured[kind]
      const delta = g - baseline
      rows[kind] = {
        steady:     g.toString(),
        deltaVsRef: (delta >= 0n ? '+' : '') + delta.toString(),
        pctVsRef:   pct(delta, baseline),
      }
    }
    // eslint-disable-next-line no-console
    console.log('\nF) Summary vs ReferenceERC721 (steady-state 3rd mint):')
    console.table(rows)
    results.summaryVsReference = { baseline: 'ReferenceERC721', rows }

    // Only assert the most load-bearing shape: PackedERC721 must be cheaper
    // than ReferenceERC721 in steady state. Everything else we report, we
    // don't enforce — the report cites the measured numbers.
    expect(measured['PackedERC721']).to.be.lessThan(measured['ReferenceERC721'])
  })
})
