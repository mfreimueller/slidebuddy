<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onDestroy, onMount } from 'svelte';
	import {
		clearNameRequest,
		loadNameRequest,
		pollNameRequest,
		saveNameRequest,
		type StoredNameRequest
	} from '#lib/nameRequest.js';
	import { api, ApiError } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import Checkbox from '#lib/components/Checkbox.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import LanguageSwitch from '#lib/components/LanguageSwitch.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import TextField from '#lib/components/TextField.svelte';
	import PinInput from '#lib/components/PinInput.svelte';
	import { loadJoined, rememberedName, saveJoined, setRememberedName } from '#lib/session.svelte.js';
	import {
		clearSession,
		cleanPin,
		courseForCode,
		fetchNameSigninList,
		filterNames,
		formatCode,
		loadSession,
		parseSigninHash,
		sapi,
		saveSession,
		signInByName,
		type NameSigninStudent,
		type StudentMe,
		type StudentSessionResponse
	} from '#lib/student.js';
	import type { JoinResponse, LookupResponse } from '#lib/types.js';

	// The QR code links here with ?code=ABC123; manual visitors type the code.
	let code = $state((page.url.searchParams.get('code') ?? '').toUpperCase());
	let name = $state(rememberedName());
	let remember = $state(true);
	let step = $state<'code' | 'name' | 'email' | 'emailonly' | 'pin' | 'link' | 'notmine' | 'names' | 'waiting'>('code');
	let email = $state(loadSession()?.email ?? '');
	let pin = $state('');
	let requestId = $state('');
	let info = $state<string | null>(null);
	let title = $state('');
	let error = $state<string | null>(null);
	let busy = $state(false);
	// Email-only sign-in (no course code): the pin step then names no course and offers no name list.
	let emailOnly = $state(false);

	// Sign-in by name: the fallback while the teacher keeps the window open.
	let nameSignin = $state(false);
	let names = $state<NameSigninStudent[]>([]);
	let nameQuery = $state('');
	let picked = $state<NameSigninStudent | null>(null);
	let namesBack = $state<'email' | 'pin'>('email');
	const shownNames = $derived(filterNames(names, nameQuery));
	// The request the teacher has to approve, and the poller waiting for the answer.
	let request = $state<StoredNameRequest | null>(null);
	let stopPoll: (() => void) | null = null;

	function friendly(err: unknown): string {
		if (err instanceof ApiError) {
			// Two codes read differently depending on the step the student is on.
			if (err.code === 'VALIDATION') return step === 'email' || step === 'emailonly' ? t.start.enterEmail : t.start.nameInvalid;
			if (err.code === 'LINK_INVALID' && step === 'pin') return t.start.pinInvalid;
			if (err.code === 'RATE_LIMITED' && step === 'names') return t.start.nameRateLimited;
		}
		return errorText(err);
	}

	async function lookupCode() {
		error = null;
		emailOnly = false;
		const cleaned = code.replace(/[\s-]+/g, '').toUpperCase();
		if (cleaned.length !== 6) {
			error = t.start.codeLength;
			return;
		}
		code = cleaned;
		busy = true;
		try {
			const res = await api<LookupResponse>('/student/lookup', { method: 'POST', body: { code: cleaned } });
			title = res.title;
			if (res.kind === 'course') {
				nameSignin = res.nameSignin === true;
				if (loadSession()) await openOwnCourse(res.title, res.courseId);
				else step = 'email';
				return;
			}
			if (res.kind === 'review') {
				await goto(resolve('/review') + `?code=${cleaned}`);
				return;
			}
			// A reload or a second tab resumes the same participant.
			if (loadJoined(cleaned)) {
				await goto(resolve('/live') + `?code=${cleaned}`, { replaceState: true });
				return;
			}
			step = 'name';
		} catch (err) {
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	function toCourses() {
		return goto(resolve('/courses'), { replaceState: true });
	}

	function toCourse(courseId: string) {
		return goto(`${resolve('/course')}?id=${encodeURIComponent(courseId)}`, { replaceState: true });
	}

	/** Already signed in: the course code leads straight to the course, if the student is on it. */
	async function openOwnCourse(courseName: string, courseId?: string) {
		try {
			const me = await sapi<StudentMe>('/student/me');
			const mine = courseForCode(me.courses, courseName, courseId);
			if (mine) await toCourse(mine.id);
			else step = 'notmine';
		} catch (err) {
			if (err instanceof ApiError && err.status === 401) step = 'email';
			else error = friendly(err);
		}
	}

	/** Asks the list endpoint, the authority on whether the window is still open. */
	async function recheckNameSignin() {
		try {
			names = (await fetchNameSigninList(code)).students;
			nameSignin = true;
		} catch (err) {
			if (err instanceof ApiError && err.code === 'NAME_SIGNIN_CLOSED') nameSignin = false;
		}
	}

	async function openNames(from: 'email' | 'pin') {
		error = info = null;
		busy = true;
		try {
			names = (await fetchNameSigninList(code)).students;
			nameQuery = '';
			picked = null;
			namesBack = from;
			step = 'names';
		} catch (err) {
			if (err instanceof ApiError && err.code === 'NAME_SIGNIN_CLOSED') nameSignin = false;
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	function forgetWaiting() {
		stopPoll?.();
		stopPoll = null;
		clearNameRequest();
		request = null;
	}

	/** Back to the name list after a declined, expired or cancelled request; the code entry if the window closed. */
	async function backToNames(message: string) {
		forgetWaiting();
		picked = null;
		busy = true;
		try {
			names = (await fetchNameSigninList(code)).students;
			nameSignin = true;
			nameQuery = '';
			step = 'names';
			error = message;
		} catch (err) {
			if (err instanceof ApiError && err.code === 'NAME_SIGNIN_CLOSED') nameSignin = false;
			step = 'code';
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	function watchRequest(immediate: boolean) {
		if (!request) return;
		stopPoll?.();
		stopPoll = pollNameRequest(
			request.requestToken,
			(o) => {
				stopPoll = null;
				if (o.kind === 'approved') {
					// The poller has stored the session already.
					clearNameRequest();
					request = null;
					step = 'link';
					void (o.session.courseId ? toCourse(o.session.courseId) : toCourses());
				} else {
					void backToNames(o.kind === 'declined' ? t.start.waitDeclined : t.start.waitExpired);
				}
			},
			{ immediate }
		);
	}

	async function confirmName() {
		if (!picked) return;
		error = null;
		busy = true;
		try {
			const res = await signInByName(code, picked.id);
			if ('session' in res) {
				// The course does not ask the teacher to approve: signed in at once.
				await finishSignin(res.session);
				return;
			}
			request = { requestToken: res.requestToken, confirmCode: res.confirmCode, name: res.name, code, title };
			saveNameRequest(request);
			step = 'waiting';
			watchRequest(false);
		} catch (err) {
			picked = null;
			if (err instanceof ApiError && err.code === 'NAME_SIGNIN_CLOSED') {
				nameSignin = false;
				step = namesBack;
			} else if (err instanceof ApiError && err.code === 'ALREADY_TAKEN') {
				try {
					names = (await fetchNameSigninList(code)).students;
				} catch (e) {
					if (e instanceof ApiError && e.code === 'NAME_SIGNIN_CLOSED') {
						nameSignin = false;
						step = namesBack;
					}
				}
			}
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	async function requestLink() {
		const res = await api<{ requestId: string }>(emailOnly ? '/student/login/email' : '/student/login', {
			method: 'POST',
			body: emailOnly ? { email: email.trim() } : { code, email: email.trim() }
		});
		requestId = res.requestId;
		pin = '';
	}

	async function submitEmail(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
			error = t.start.enterEmail;
			return;
		}
		busy = true;
		try {
			await requestLink();
			step = 'pin';
			if (nameSignin && !emailOnly) void recheckNameSignin();
		} catch (err) {
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	async function resend() {
		error = info = null;
		busy = true;
		try {
			await requestLink();
			info = t.start.resent;
		} catch (err) {
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	async function finishSignin(res: StudentSessionResponse) {
		saveSession({ sessionToken: res.sessionToken, email: res.email, name: res.name });
		await (res.courseId ? toCourse(res.courseId) : toCourses());
	}

	async function submitPin(e: SubmitEvent) {
		e.preventDefault();
		error = info = null;
		if (cleanPin(pin).length !== 6) {
			error = t.start.pinLength;
			return;
		}
		busy = true;
		try {
			await finishSignin(
				await api<StudentSessionResponse>('/student/login/verify', { method: 'POST', body: { requestId, pin: cleanPin(pin) } })
			);
		} catch (err) {
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	/** The mailed link is `/#/signin?t=…`: the app is path-routed, so the home page picks it up. */
	async function verifyLink(token: string) {
		step = 'link';
		try {
			await finishSignin(await api<StudentSessionResponse>('/student/login/verify', { method: 'POST', body: { token } }));
		} catch (err) {
			step = 'code';
			error =
				err instanceof ApiError && err.code === 'LINK_INVALID'
					? t.start.linkExpired
					: friendly(err);
		}
	}

	function otherEmail() {
		clearSession();
		email = '';
		error = null;
		step = emailOnly ? 'emailonly' : 'email';
	}

	function openEmailOnly() {
		error = null;
		emailOnly = true;
		step = 'emailonly';
	}

	function backToCode() {
		emailOnly = false;
		error = null;
		step = 'code';
	}

	function lookup(e: SubmitEvent) {
		e.preventDefault();
		void lookupCode();
	}

	async function submitName(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		if (name.trim() === '') {
			error = t.start.enterName;
			return;
		}
		busy = true;
		try {
			const res = await api<JoinResponse>('/student/join', { method: 'POST', body: { code, name: name.trim() } });
			saveJoined({ code, token: res.token, name: res.name });
			setRememberedName(remember ? name.trim() : null);
			await goto(resolve('/live') + `?code=${code}`);
		} catch (err) {
			if (err instanceof ApiError && err.code === 'USE_REVIEW') {
				await goto(resolve('/review') + `?code=${code}`);
				return;
			}
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	onDestroy(() => stopPoll?.());

	onMount(() => {
		const token = parseSigninHash(location.hash);
		if (token) {
			history.replaceState(null, '', location.pathname + location.search);
			void verifyLink(token);
			return;
		}
		// A reload while waiting for the teacher keeps waiting.
		const pending = loadNameRequest();
		if (pending) {
			request = pending;
			code = pending.code;
			title = pending.title;
			nameSignin = true;
			namesBack = 'email';
			step = 'waiting';
			watchRequest(true);
			return;
		}
		if (code) void lookupCode();
		// Signed in and no code: the student's courses are the home view. "Add a course code" opens ?add=1.
		else if (loadSession() && !page.url.searchParams.has('add')) void goto(resolve('/courses'), { replaceState: true });
	});
</script>

<svelte:head><title>{t.start.pageTitle}</title></svelte:head>

<main>
	<div class="card">
		<div class="toprow">
			<Logo />
			<LanguageSwitch />
		</div>
		{#if step === 'code'}
			<div class="head">
				<h1 class="t-h1">{t.start.joinHeading}</h1>
				<p class="t-body-l">{t.start.joinLead}</p>
			</div>
			<form onsubmit={lookup} novalidate>
				<TextField label={t.start.codeLabel} bind:value={code} placeholder="ABC234" mono {error} required />
				<Button type="submit" size="l" block loading={busy}>{t.start.join}</Button>
				<Button variant="ghost" block onclick={openEmailOnly}>{t.start.signedInBefore}</Button>
			</form>
		{:else if step === 'link'}
			<div class="head" aria-busy="true">
				<h1 class="t-h1">{t.start.signingIn}</h1>
			</div>
		{:else if step === 'email'}
			<div class="head">
				<span class="chip"><Badge tone="neutral">{title} · {formatCode(code)}</Badge></span>
				<h1 class="t-h1">{t.start.emailHeading}</h1>
				<p class="t-body-l">
					{t.start.emailLead(title)}
				</p>
			</div>
			<form onsubmit={submitEmail} novalidate>
				<TextField
					label={t.start.emailLabel}
					type="email"
					autocomplete="email"
					bind:value={email}
					placeholder={t.start.emailPlaceholder}
					hint={t.start.emailHint}
					{error}
					required
				/>
				<Button type="submit" size="l" block loading={busy}>{t.start.sendLink}</Button>
				{#if nameSignin}
					<Button variant="ghost" block loading={busy} onclick={() => openNames('email')}>{t.start.pickNameInstead}</Button>
				{/if}
				<Button variant="ghost" block onclick={() => ((step = 'code'), (error = null))}>{t.start.otherCode}</Button>
			</form>
		{:else if step === 'emailonly'}
			<div class="head">
				<h1 class="t-h1">{t.start.emailOnlyHeading}</h1>
				<p class="t-body-l">{t.start.emailOnlyLead}</p>
			</div>
			<form onsubmit={submitEmail} novalidate>
				<TextField
					label={t.start.emailLabel}
					type="email"
					autocomplete="email"
					bind:value={email}
					placeholder={t.start.emailPlaceholder}
					hint={t.start.emailHint}
					{error}
					required
				/>
				<Button type="submit" size="l" block loading={busy}>{t.start.sendLink}</Button>
				<Button variant="ghost" block onclick={backToCode}>{t.start.enterCourseCode}</Button>
			</form>
		{:else if step === 'pin'}
			<div class="head">
				<div class="seal"><Icon name="check" size={56} /></div>
				<h1 class="t-h1">{t.start.checkMailHeading}</h1>
				<p class="t-body-l">
					{emailOnly ? t.start.checkMailLeadEmailOnly(email.trim()) : t.start.checkMailLead(email.trim(), title)}
				</p>
			</div>
			<form onsubmit={submitPin} novalidate>
				<PinInput label={t.start.pinLabel} bind:value={pin} {error} />
				{#if info}<p class="t-body-m info" role="status">{info}</p>{/if}
				<Button type="submit" size="l" block loading={busy}>{t.start.signIn}</Button>
				<p class="t-body-s hint">
					{t.start.noMailHint}
				</p>
				{#if nameSignin && !emailOnly}
					<Button variant="ghost" block loading={busy} onclick={() => openNames('pin')}>{t.start.pickNameInstead}</Button>
				{/if}
				{#if emailOnly}
					<Button variant="ghost" block onclick={backToCode}>{t.start.enterCourseCode}</Button>
				{/if}
				<Button variant="ghost" block onclick={resend}>{t.start.resend}</Button>
				<Button variant="ghost" block onclick={otherEmail}>{t.start.otherEmail}</Button>
			</form>
		{:else if step === 'names'}
			{#if picked}
				<div class="head">
					<span class="chip"><Badge tone="neutral">{title} · {formatCode(code)}</Badge></span>
					<h1 class="t-h1">{t.start.signInAs(picked.name)}</h1>
					<p class="t-body-l">{t.start.onlyOwnName}</p>
				</div>
				<div class="form">
					{#if error}<p class="t-body-m err" role="alert">{error}</p>{/if}
					<Button size="l" block loading={busy} onclick={confirmName}>{t.start.yesSignIn}</Button>
					<Button variant="ghost" block onclick={() => ((picked = null), (error = null))}>{t.start.noGoBack}</Button>
				</div>
			{:else}
				<div class="head">
					<span class="chip"><Badge tone="neutral">{title} · {formatCode(code)}</Badge></span>
					<h1 class="t-h1">{t.start.pickNameHeading}</h1>
				</div>
				<div class="form">
					<TextField label={t.start.searchName} bind:value={nameQuery} autocomplete="off" />
					{#if error}<p class="t-body-m err" role="alert">{error}</p>{/if}
					{#if shownNames.length > 0}
						<ul class="names" aria-label={t.start.namesIn(title)}>
							{#each shownNames as s (s.id)}
								<li><button type="button" class="name" onclick={() => ((picked = s), (error = null))}>{s.name}</button></li>
							{/each}
						</ul>
					{:else}
						<p class="t-body-m hint" role="status">{names.length === 0 ? t.start.noNamesLeft : t.start.noNameMatches}</p>
					{/if}
					<p class="t-body-s hint">{t.start.notInList}</p>
					<Button variant="ghost" block onclick={() => ((step = namesBack), (error = null))}>{t.common.back}</Button>
				</div>
			{/if}
		{:else if step === 'waiting' && request}
			<div class="head">
				<span class="chip"><Badge tone="neutral">{request.title ? `${request.title} · ` : ''}{formatCode(request.code)}</Badge></span>
				<h1 class="t-h1">{t.start.waitHeading(request.name)}</h1>
				<p class="t-body-l">{t.start.waitLead}</p>
			</div>
			<div class="form">
				<p class="confirm-code">{request.confirmCode}</p>
				<p class="t-body-m hint" role="status" aria-live="polite">{t.start.waitStatus}</p>
				<Button variant="ghost" block onclick={() => backToNames(t.start.waitCancelled)}>{t.start.waitCancel}</Button>
			</div>
		{:else if step === 'notmine'}
			<div class="head">
				<h1 class="t-h1">{t.start.notMineHeading}</h1>
				<p class="t-body-l">{t.start.notMineLead(loadSession()?.email ?? t.start.anotherStudent, title)}</p>
			</div>
			<form onsubmit={(e) => e.preventDefault()}>
				<Button size="l" block onclick={otherEmail}>{t.start.signInOther}</Button>
				<Button variant="ghost" block onclick={() => ((step = 'code'), (error = null))}>{t.start.otherCode}</Button>
			</form>
		{:else}
			<div class="head">
				{#if title}<span class="chip"><Badge tone="neutral">{title}</Badge></span>{/if}
				<h1 class="t-h1">{t.start.nameHeading}</h1>
				<p class="t-body-l">{t.start.nameLead}</p>
			</div>
			<form onsubmit={submitName} novalidate>
				<TextField label={t.start.nameLabel} bind:value={name} placeholder={t.start.namePlaceholder} {error} required />
				<Checkbox bind:checked={remember}>{t.start.rememberName}</Checkbox>
				<Button type="submit" size="l" block loading={busy}>{t.start.joinPresentation}</Button>
				<Button variant="ghost" block onclick={() => ((step = 'code'), (error = null))}>{t.start.otherCode}</Button>
			</form>
		{/if}
	</div>
</main>

<style>
	main {
		display: grid;
		place-items: center;
		min-height: 100vh;
		padding: var(--space-6) var(--space-5);
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		width: 100%;
		max-width: 400px;
	}
	.head {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.toprow {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.chip {
		align-self: flex-start;
	}
	.head p {
		color: var(--color-text-secondary);
	}
	.seal {
		display: grid;
		place-items: center;
		width: 112px;
		height: 112px;
		border-radius: var(--radius-full);
		background: var(--color-bg-selected);
		color: var(--color-text-action);
	}
	.hint,
	.info {
		margin: 0;
		color: var(--color-text-muted);
	}
	.names {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.name {
		width: 100%;
		min-height: 56px;
		padding: var(--space-3) var(--space-4);
		text-align: left;
		font: inherit;
		font-size: 1.125rem;
		color: var(--color-text-primary);
		background: var(--color-bg-surface);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		cursor: pointer;
	}
	.name:hover {
		background: var(--color-bg-selected);
	}
	.name:focus-visible {
		outline: 2px solid var(--color-text-action);
		outline-offset: 2px;
	}
	.confirm-code {
		margin: 0;
		text-align: center;
		font-family: var(--font-mono);
		font-size: 4.5rem;
		font-weight: 700;
		line-height: 1.1;
		letter-spacing: 0.1em;
		color: var(--color-text-primary);
		background: var(--color-bg-selected);
		border-radius: var(--radius-md);
		padding: var(--space-5) var(--space-4);
	}
	.err {
		margin: 0;
		color: var(--color-text-danger);
	}
	form,
	.form {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
</style>
