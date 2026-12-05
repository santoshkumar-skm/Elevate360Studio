import {useState} from 'react';
import {signedIn,signIn,signOut} from '../api/cloud';
export function CloudLogin() {
    const [open,setOpen]=useState(false);
    const [message,setMessage]=useState('');
    return <div style={{position:'fixed',right:12,top:12,zIndex:10000}}>
        <button onClick={()=>{if(signedIn()){signOut();location.reload()}else setOpen(!open)}}>{signedIn()?'Sign out':'Cloud sign in'}</button>
        {open && <form style={{background:'#fff',color:'#222',padding:12,display:'grid',gap:8}} onSubmit={async e=>{
            e.preventDefault();const fields=new FormData(e.currentTarget);
            try{await signIn(String(fields.get('email')),String(fields.get('password')));setOpen(false);setMessage('')}catch(err){setMessage(String(err))}
        }}><label>Email <input type="email" name="email" autoComplete="username" required/></label>
        <label>Password <input type="password" name="password" autoComplete="current-password" required/></label>
        <button>Sign in</button><span role="status">{message}</span></form>}
    </div>;
}
