'use client'

import { useActionState, useState, useTransition } from 'react'
import { createList, joinList, newInvite, updateList, linkCategory, unlinkCategory } from '@/app/actions'
import { Icon, btn, cx } from './ui'
import { useT } from '@/i18n/client'

const field =
  'min-h-12 w-full rounded-xl bg-surface px-4 text-[15px] text-ink placeholder:text-faint shadow-[inset_0_0_0_1px_var(--color-active)] outline-none focus:shadow-[inset_0_0_0_1px_var(--color-accent)] lg:min-h-10 lg:rounded-lg lg:text-sm'

export function CreateListForm() {
  const [state, action, pending] = useActionState(async (_: unknown, fd: FormData) => createList(fd), null)
  const t = useT()
  return (
    <form action={action} className="flex flex-col gap-2" id="new">
      <div className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="new-list" className="sr-only">
          {t.lists.listName}
        </label>
        <input id="new-list" name="name" required maxLength={40} placeholder={t.lists.newListPlaceholder} className={field} />
        <button className={cx(btn.primary, 'shrink-0')} disabled={pending}>
          {t.lists.createList}
        </button>
      </div>
      {state && !state.ok && (
        <p role="alert" className="text-[13px] text-danger">
          {state.error}
        </p>
      )}
    </form>
  )
}

export function JoinListForm({ defaultCode = '' }: { defaultCode?: string }) {
  const [state, action, pending] = useActionState(async (_: unknown, fd: FormData) => joinList(fd), null)
  const t = useT()
  return (
    <form action={action} className="flex flex-col gap-2" id="join">
      <div className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="join-code" className="sr-only">
          {t.lists.inviteCode}
        </label>
        <input
          id="join-code"
          name="code"
          required
          defaultValue={defaultCode}
          placeholder={t.lists.invitePlaceholder}
          autoCapitalize="characters"
          className={cx(field, 'font-display tracking-wider uppercase placeholder:normal-case placeholder:tracking-normal')}
        />
        <button className={cx(btn.secondary, 'shrink-0')} disabled={pending}>
          {pending ? t.lists.joining : t.lists.join}
        </button>
      </div>
      {state && !state.ok && (
        <p role="alert" className="text-[13px] text-danger">
          {state.error}
        </p>
      )}
    </form>
  )
}

export function InviteBox({ listId, code, canReset }: { listId: string; code: string; canReset: boolean }) {
  const [copied, setCopied] = useState<'link' | 'code' | null>(null)
  const [pending, start] = useTransition()
  const t = useT()
  async function copy(what: 'link' | 'code') {
    try {
      await navigator.clipboard.writeText(what === 'link' ? `${window.location.origin}/join/${code}` : code)
      setCopied(what)
      setTimeout(() => setCopied(null), 1800)
    } catch {
      setCopied(null)
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <span className="flex min-h-12 flex-1 items-center rounded-xl bg-surface px-4 font-display text-lg font-semibold tracking-[0.08em] lg:min-h-10">
          {code}
        </span>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <button type="button" onClick={() => copy('link')} className={cx(btn.primary, 'shrink-0')} aria-live="polite">
            <Icon.link size={16} />
            {copied === 'link' ? t.invite.linkCopied : t.invite.copyLink}
          </button>
          <button type="button" onClick={() => copy('code')} className={cx(btn.secondary, 'shrink-0')} aria-live="polite">
            <Icon.copy size={16} />
            {copied === 'code' ? t.invite.codeCopied : t.invite.copyCode}
          </button>
        </div>
      </div>
      <p className="text-[12.5px] text-muted">{t.invite.help}</p>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        {canReset && (
          <button
            type="button"
            disabled={pending}
            onClick={() => start(async () => void (await newInvite(listId)))}
            className="min-h-9 text-muted underline-offset-4 hover:text-ink hover:underline"
          >
            {pending ? t.invite.makingCode : t.invite.newCode}
          </button>
        )}
      </div>
    </div>
  )
}

export function PlayableSwitch({ listId, value, disabled }: { listId: string; value: boolean; disabled: boolean }) {
  const [on, setOn] = useState(value)
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const t = useT()
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={t.settings.onlyPlayable}
        disabled={disabled || pending}
        onClick={() => {
          const next = !on
          setOn(next)
          start(async () => {
            const res = await updateList(listId, null, next)
            if (!res.ok) {
              setOn(!next)
              setError(res.error)
            }
          })
        }}
        className={cx('flex h-7 w-12 shrink-0 rounded-full p-[3px] transition-colors', on ? 'justify-end bg-accent' : 'justify-start bg-[#3a3f4a]', disabled && 'opacity-60')}
      >
        <span className={cx('size-[22px] rounded-full', on ? 'bg-ground' : 'bg-ink')} />
      </button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  )
}

export function RenameList({ listId, name }: { listId: string; name: string }) {
  const [pending, start] = useTransition()
  const [value, setValue] = useState(name)
  const [msg, setMsg] = useState<string | null>(null)
  const t = useT()
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const res = await updateList(listId, value, null)
          setMsg(res.ok ? t.common.saved : res.error)
        })
      }}
    >
      <label htmlFor="list-name" className="sr-only">
        {t.lists.listName}
      </label>
      <input id="list-name" value={value} onChange={(e) => setValue(e.target.value)} maxLength={40} className={field} />
      <button className={cx(btn.secondary, 'shrink-0')} disabled={pending || !value.trim() || value === name}>
        {t.settings.rename}
      </button>
      {msg && <span className="self-center text-[13px] text-muted">{msg}</span>}
    </form>
  )
}

export function LinkCategoryControl({
  listId,
  mine,
}: {
  listId: string
  mine: { id: number; name: string; count: number; linked: boolean }[]
}) {
  const [pending, start] = useTransition()
  const [msg, setMsg] = useState<string | null>(null)
  const t = useT()
  const available = mine.filter((c) => !c.linked)
  if (mine.length === 0) {
    return <p className="text-[13px] text-muted">{t.settings.linkHint}</p>
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {mine
          .filter((c) => c.linked)
          .map((c) => (
            <button
              key={c.id}
              type="button"
              disabled={pending}
              onClick={() => start(async () => void (await unlinkCategory(listId, c.id)))}
              className="flex min-h-9 items-center gap-2 rounded-full bg-active px-3.5 text-[13.5px]"
              aria-label={t.settings.unlink(c.name)}
            >
              {c.name} <span className="text-muted">{t.settings.unlinkWord}</span>
            </button>
          ))}
      </div>
      {available.length > 0 && (
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault()
            const id = Number(new FormData(e.currentTarget).get('category'))
            start(async () => {
              const res = await linkCategory(listId, id)
              setMsg(res.ok ? t.settings.linked(res.data) : res.error)
            })
          }}
        >
          <label htmlFor="link-cat" className="sr-only">
            {t.settings.categoryToLink}
          </label>
          <select id="link-cat" name="category" className={field}>
            {available.map((c) => (
              <option key={c.id} value={c.id}>
                {t.settings.categoryOption(c.name, c.count)}
              </option>
            ))}
          </select>
          <button className={cx(btn.secondary, 'shrink-0')} disabled={pending}>
            {t.settings.linkCategory}
          </button>
        </form>
      )}
      {msg && <p className="text-[13px] text-muted">{msg}</p>}
    </div>
  )
}
