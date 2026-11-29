<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import Checkbox from '#lib/components/Checkbox.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Logo from '#lib/components/Logo.svelte';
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
	let step = $state<'code' | 'name' | 'email' | 'pin' | 'link' | 'notmine' | 'names'>('code');
	let email = $state(loadSession()?.email ?? '');
	let pin = $state('');
	let requestId = $state('');
	let info = $state<string | null>(null);
	let title = $state('');
	let error = $state<string | null>(null);
	let busy = $state(false);

	// Sign-in by name: the fallback while the teacher keeps the window open.
	let nameSignin = $state(false);
	let names = $state<NameSigninStudent[]>([]);
	let nameQuery = $state('');
	let picked = $state<NameSigninStudent | null>(null);
	let namesBack = $state<'email' | 'pin'>('email');
	const shownNames = $derived(filterNames(names, nameQuery));

	function friendly(err: unknown): string {
		if (!(err instanceof ApiError)) return 'Something went wrong.';
		switch (err.code) {
			case 'CODE_NOT_FOUND':
				return 'We couldn’t find a presentation with this code. Check the spelling.';
			case 'RATE_LIMITED':
				return 'Too many attempts. Please wait a minute and try again.';
			case 'USE_REVIEW':
				return 'This is a review code. Look it up again to open the review.';
			case 'VALIDATION':
				return step === 'email' ? 'Please enter your school email address.' : 'Please enter your name (max 60 characters).';
			case 'NAME_SIGNIN_CLOSED':
				return 'Sign-in by name is closed. Use the mail or ask your teacher.';
			case 'ALREADY_TAKEN':
				return 'This name was just taken. If that wasn’t you, tell your teacher.';
			case 'LINK_INVALID':
				return step === 'pin' ? 'That code doesn’t match, or it has expired. Check the mail, or send a new link.' : err.message;
			default:
				return err.message;
		}
	}

	async function lookupCode() {
		error = null;
		const cleaned = code.replace(/[\s-]+/g, '').toUpperCase();
		if (cleaned.length !== 6) {
			error = 'Codes have 6 letters or digits.';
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

	async function confirmName() {
		if (!picked) return;
		error = null;
		busy = true;
		try {
			await finishSignin(await signInByName(code, picked.id));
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
		const res = await api<{ requestId: string }>('/student/login', { method: 'POST', body: { code, email: email.trim() } });
		requestId = res.requestId;
		pin = '';
	}

	async function submitEmail(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
			error = 'Please enter your school email address.';
			return;
		}
		busy = true;
		try {
			await requestLink();
			step = 'pin';
			if (nameSignin) void recheckNameSignin();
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
			info = 'We sent a new link. Older links and codes no longer work.';
		} catch (err) {
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	async function finishSignin(res: StudentSessionResponse) {
		saveSession({ sessionToken: res.sessionToken, email: res.email, name: res.name });
		await toCourse(res.courseId);
	}

	async function submitPin(e: SubmitEvent) {
		e.preventDefault();
		error = info = null;
		if (cleanPin(pin).length !== 6) {
			error = 'The code has 6 digits.';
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
					? 'This sign-in link has expired or was already used. Enter your course code to get a new one.'
					: friendly(err);
		}
	}

	function otherEmail() {
		clearSession();
		email = '';
		error = null;
		step = 'email';
	}

	function lookup(e: SubmitEvent) {
		e.preventDefault();
		void lookupCode();
	}

	async function submitName(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		if (name.trim() === '') {
			error = 'Please enter your name.';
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

	onMount(() => {
		const token = parseSigninHash(location.hash);
		if (token) {
			history.replaceState(null, '', location.pathname + location.search);
			void verifyLink(token);
			return;
		}
		if (code) void lookupCode();
		// Signed in and no code: the student's courses are the home view. "Add a course code" opens ?add=1.
		else if (loadSession() && !page.url.searchParams.has('add')) void goto(resolve('/courses'), { replaceState: true });
	});
</script>

<svelte:head><title>Join · SlideBuddy</title></svelte:head>

<main>
	<div class="card">
		<Logo />
		{#if step === 'code'}
			<div class="head">
<h1 class="t-h1">Join the presentation</h1>
				<p class="t-body-l">Enter the code from your teacher’s slide.</p>
			</div>
			<form onsubmit={lookup} novalidate>
				<TextField label="Code" bind:value={code} placeholder="ABC234" mono {error} required />
				<Button type="submit" size="l" block loading={busy}>Join</Button>
			</form>
		{:else if step === 'link'}
			<div class="head" aria-busy="true">
				<h1 class="t-h1">Signing you in…</h1>
			</div>
		{:else if step === 'email'}
			<div class="head">
				<span class="chip"><Badge tone="neutral">{title} · {formatCode(code)}</Badge></span>
				<h1 class="t-h1">Sign in with your school email</h1>
				<p class="t-body-l">
					This code belongs to the course {title}. We mail you a sign-in link — you only need to do this once per device.
				</p>
			</div>
			<form onsubmit={submitEmail} novalidate>
				<TextField
					label="School email"
					type="email"
					autocomplete="email"
					bind:value={email}
					placeholder="anna.berger@school.at"
					hint="The address your school gave you."
					{error}
					required
				/>
				<Button type="submit" size="l" block loading={busy}>Send sign-in link</Button>
				{#if nameSignin}
					<Button variant="ghost" block loading={busy} onclick={() => openNames('email')}>No mail? Pick your name</Button>
				{/if}
				<Button variant="ghost" block onclick={() => ((step = 'code'), (error = null))}>Use a different code</Button>
			</form>
		{:else if step === 'pin'}
			<div class="head">
				<div class="seal"><Icon name="check" size={56} /></div>
				<h1 class="t-h1">Check your school mail</h1>
				<p class="t-body-l">
					If {email.trim()} is on the list for {title}, a sign-in link is on its way. Open it on this device — or type the
					6-digit code from the mail here.
				</p>
			</div>
			<form onsubmit={submitPin} novalidate>
				<PinInput label="Code from the mail" bind:value={pin} {error} />
				{#if info}<p class="t-body-m info" role="status">{info}</p>{/if}
				<Button type="submit" size="l" block loading={busy}>Sign in</Button>
				<p class="t-body-s hint">
					Nothing after a few minutes? Check your spam folder, then ask your teacher whether your address is on the course
					list.
				</p>
				{#if nameSignin}
					<Button variant="ghost" block loading={busy} onclick={() => openNames('pin')}>No mail? Pick your name</Button>
				{/if}
				<Button variant="ghost" block onclick={resend}>Send a new link</Button>
				<Button variant="ghost" block onclick={otherEmail}>Use a different email</Button>
			</form>
		{:else if step === 'names'}
			{#if picked}
				<div class="head">
					<span class="chip"><Badge tone="neutral">{title} · {formatCode(code)}</Badge></span>
					<h1 class="t-h1">Sign in as {picked.name}?</h1>
					<p class="t-body-l">Only pick your own name. Your teacher can see how you signed in.</p>
				</div>
				<div class="form">
					{#if error}<p class="t-body-m err" role="alert">{error}</p>{/if}
					<Button size="l" block loading={busy} onclick={confirmName}>Yes, sign in</Button>
					<Button variant="ghost" block onclick={() => ((picked = null), (error = null))}>No, go back</Button>
				</div>
			{:else}
				<div class="head">
					<span class="chip"><Badge tone="neutral">{title} · {formatCode(code)}</Badge></span>
					<h1 class="t-h1">Pick your name</h1>
				</div>
				<div class="form">
					<TextField label="Search for your name" bind:value={nameQuery} autocomplete="off" />
					{#if error}<p class="t-body-m err" role="alert">{error}</p>{/if}
					{#if shownNames.length > 0}
						<ul class="names" aria-label="Names in {title}">
							{#each shownNames as s (s.id)}
								<li><button type="button" class="name" onclick={() => ((picked = s), (error = null))}>{s.name}</button></li>
							{/each}
						</ul>
					{:else}
						<p class="t-body-m hint" role="status">{names.length === 0 ? 'No names left in the list.' : 'No name matches your search.'}</p>
					{/if}
					<p class="t-body-s hint">Not in the list? Ask your teacher.</p>
					<Button variant="ghost" block onclick={() => ((step = namesBack), (error = null))}>Back</Button>
				</div>
			{/if}
		{:else if step === 'notmine'}
			<div class="head">
				<h1 class="t-h1">This code is for a course you’re not on</h1>
				<p class="t-body-l">You are signed in as {loadSession()?.email ?? 'another student'}, who isn’t on the list for {title}.</p>
			</div>
			<form onsubmit={(e) => e.preventDefault()}>
				<Button size="l" block onclick={otherEmail}>Sign in with another email</Button>
				<Button variant="ghost" block onclick={() => ((step = 'code'), (error = null))}>Use a different code</Button>
			</form>
		{:else}
			<div class="head">
				{#if title}<span class="chip"><Badge tone="neutral">{title}</Badge></span>{/if}
				<h1 class="t-h1">What’s your name?</h1>
				<p class="t-body-l">Only your teacher sees your name. The projector shows your initials at most.</p>
			</div>
			<form onsubmit={submitName} novalidate>
				<TextField label="Your name" bind:value={name} placeholder="e.g. Anna Berger" {error} required />
				<Checkbox bind:checked={remember}>Remember my name on this device</Checkbox>
				<Button type="submit" size="l" block loading={busy}>Join presentation</Button>
				<Button variant="ghost" block onclick={() => ((step = 'code'), (error = null))}>Use a different code</Button>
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
