const { chromium, expect }=require('@playwright/test');
// The editorial landing redesign retired Lenis smooth scrolling: the page uses
// native scrolling under every motion preference. Guard that no scroll hijack
// returns, that navigation still works, and that content is server-visible.
(async()=>{const b=await chromium.launch();try{
 const c=await b.newContext({viewport:{width:1440,height:900}});const p=await c.newPage();await p.goto('http://localhost:3000');await expect(p.locator('h1')).toBeVisible();
 for(const reducedMotion of ['no-preference','reduce']){await p.emulateMedia({reducedMotion});await expect(p.locator('html')).not.toHaveClass(/lenis/);}
 await p.mouse.wheel(0,1200);await expect.poll(()=>p.evaluate(()=>scrollY)).toBeGreaterThan(0);
 await p.getByRole('link',{name:'Sign in',exact:true}).first().click();await p.waitForURL('**/login',{timeout:30000});await expect(p.locator('#login-email')).toBeVisible({timeout:30000});await c.close();
 const n=await b.newContext({javaScriptEnabled:false});const q=await n.newPage();await q.goto('http://localhost:3000');await expect(q.locator('h1')).toContainText('You make the video.');await n.close();
 console.log('PASS native scrolling under both motion preferences, route navigation, and server-visible content without JavaScript');
}finally{await b.close()}})().catch(e=>{console.error(e);process.exit(1)});
