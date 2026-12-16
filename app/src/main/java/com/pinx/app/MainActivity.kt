package com.pinx.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.staggeredgrid.LazyVerticalStaggeredGrid
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridCells
import androidx.compose.foundation.lazy.staggeredgrid.items as staggeredItems
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.launch
import java.io.IOException
import coil.compose.AsyncImage

private val Bg=Color(0xFF101010)
private val SurfaceDark=Color(0xFF1C1C1E)
private val Accent=Color(0xFFE60023)
private val Muted=Color(0xFF9B9B9B)

data class Pin(val id:Int,val title:String,val creator:String,val image:String,val height:Int,val tags:List<String>)

private val samplePins=listOf(
 Pin(1,"Neon city at night","visual.archive","https://images.unsplash.com/photo-1519608487953-e999c86e7455?w=700",245,listOf("city","night","neon","art")),
 Pin(2,"Anime art inspiration","daily.frames","https://images.unsplash.com/photo-1578632767115-351597cf2477?w=700",310,listOf("anime","art","illustration")),
 Pin(3,"Dreamy landscape","moodboard.jpg","https://images.unsplash.com/photo-1470770841072-f978cf4d019e?w=700",220,listOf("nature","landscape","aesthetic")),
 Pin(4,"Character design study","sketch.room","https://images.unsplash.com/photo-1547891654-e66ed7ebb968?w=700",285,listOf("art","design","anime")),
 Pin(5,"Minimal room setup","spaceandform","https://images.unsplash.com/photo-1616486338812-3dadae4b4ace?w=700",235,listOf("room","interior","minimal")),
 Pin(6,"Golden hour portrait","portrait.lab","https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=700",300,listOf("portrait","fashion","photo")),
 Pin(7,"Retro game mood","pixel.vault","https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=700",215,listOf("gaming","retro","design")),
 Pin(8,"Ocean blue palette","color.notes","https://images.unsplash.com/photo-1500375592092-40eb2168fd21?w=700",275,listOf("ocean","blue","aesthetic"))
)

class MainActivity:ComponentActivity(){
 override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState);setContent{PinXApp()}}
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PinXApp(){
 val context=LocalContext.current
 val scope= rememberCoroutineScope()
 var query by remember{mutableStateOf("")}
 var activeQuery by remember{mutableStateOf("")}
 var selectedTab by remember{mutableStateOf("Home")}
 var selectedPin by remember{mutableStateOf<Pin?>(null)}
 val keyboard=LocalSoftwareKeyboardController.current
 val prefsFlow=remember(context){context.pinxStore.data.catch{error->if(error is IOException)emit(emptyPreferences())else throw error}}
 val prefs by prefsFlow.collectAsState(initial=emptyPreferences())
 val savedIds=prefs.savedPinIds()
 val history=prefs.searchHistory()

 fun runSearch(term:String){
  val clean=term.trim()
  if(clean.isNotBlank()){
   query=clean
   activeQuery=clean
   selectedTab="Home"
   scope.launch{saveSearch(context,clean)}
  }
 }
 fun toggleSaved(pin:Pin){
  scope.launch{savePinState(context,pin.id,pin.id !in savedIds)}
 }

 val visiblePins=remember(activeQuery,selectedTab,savedIds){
  when(selectedTab){
   "Saved"->samplePins.filter{it.id in savedIds}
   else->if(activeQuery.isBlank())samplePins else{
    val words=activeQuery.lowercase().split(Regex("\\s+")).filter{it.length>2}
    val matched=samplePins.filter{p->
     val text=(p.title+" "+p.tags.joinToString(" ")).lowercase()
     words.any{text.contains(it)}
    }
    if(matched.isNotEmpty())matched else emptyList()
   }
  }
 }

 MaterialTheme(colorScheme=darkColorScheme(background=Bg,surface=SurfaceDark,primary=Accent,onBackground=Color.White,onSurface=Color.White)){
  Scaffold(containerColor=Bg,topBar={
   Column(Modifier.fillMaxWidth().background(Bg).padding(horizontal=16.dp,vertical=10.dp)){
    Row(verticalAlignment=Alignment.CenterVertically){
     Text("PINX",color=Accent,fontSize=27.sp,fontWeight=FontWeight.Black,letterSpacing=1.sp)
     Spacer(Modifier.width(12.dp))
     Text(if(activeQuery.isBlank())"Find your inspiration" else "Inspired by “"+activeQuery+"”",color=Color.White,fontSize=14.sp,fontWeight=FontWeight.Medium,modifier=Modifier.weight(1f),maxLines=1)
     IconButton(onClick={selectedTab="Profile"}){Icon(Icons.Default.AccountCircle,contentDescription="Profile",tint=Color.White)}
    }
    Spacer(Modifier.height(8.dp))
    OutlinedTextField(value=query,onValueChange={query=it},modifier=Modifier.fillMaxWidth(),placeholder={Text("Search ideas, art, GIFs...",color=Muted)},leadingIcon={Icon(Icons.Default.Search,contentDescription=null,tint=Muted)},trailingIcon={if(query.isNotEmpty())IconButton(onClick={query=""}){Icon(Icons.Default.Close,contentDescription="Clear",tint=Muted)}},singleLine=true,shape=RoundedCornerShape(16.dp),colors=OutlinedTextFieldDefaults.colors(focusedContainerColor=SurfaceDark,unfocusedContainerColor=SurfaceDark,focusedBorderColor=Accent,unfocusedBorderColor=SurfaceDark,focusedTextColor=Color.White,unfocusedTextColor=Color.White),keyboardOptions=KeyboardOptions(imeAction=ImeAction.Search),keyboardActions=KeyboardActions(onSearch={runSearch(query);keyboard?.hide()}))
    if(history.isNotEmpty()&&query.isBlank()){
     Spacer(Modifier.height(7.dp))
     LazyRow(horizontalArrangement=Arrangement.spacedBy(7.dp),contentPadding=PaddingValues(end=4.dp)){
      items(history.take(8)){term->
       Surface(color=SurfaceDark,shape=RoundedCornerShape(30.dp),modifier=Modifier.clickable{runSearch(term)}){
        Row(Modifier.padding(horizontal=11.dp,vertical=7.dp),verticalAlignment=Alignment.CenterVertically){
         Icon(Icons.Default.History,contentDescription=null,tint=Muted,modifier=Modifier.size(14.dp))
         Spacer(Modifier.width(5.dp))
         Text(term,color=Color.White,fontSize=11.sp,maxLines=1)
        }
       }
      }
     }
    }
   }
  },bottomBar={
   NavigationBar(containerColor=Color(0xFF181818),contentColor=Color.White){
    listOf("Home" to Icons.Default.Home,"Explore" to Icons.Default.Explore,"Saved" to Icons.Default.Bookmark,"Profile" to Icons.Default.Person).forEach{(name,icon)->
     NavigationBarItem(selected=selectedTab==name,onClick={selectedTab=name},icon={Icon(icon,contentDescription=name)},label={Text(name,fontSize=10.sp)},colors=NavigationBarItemDefaults.colors(selectedIconColor=Color.White,selectedTextColor=Color.White,indicatorColor=Accent,unselectedIconColor=Muted,unselectedTextColor=Muted))
    }
   }
  }){padding->
   when(selectedTab){
    "Profile"->ProfileScreen(savedIds.size,history.size,{scope.launch{clearSearchHistory(context)}})
    "Explore"->ExploreScreen(::runSearch)
    else->Column(Modifier.fillMaxSize().padding(padding)){
     if(activeQuery.isNotBlank()&&selectedTab=="Home")Row(Modifier.fillMaxWidth().padding(horizontal=16.dp,vertical=8.dp),verticalAlignment=Alignment.CenterVertically){
      Text("Demo matches for “"+activeQuery+"”",color=Color.White,fontWeight=FontWeight.SemiBold,modifier=Modifier.weight(1f))
      TextButton(onClick={activeQuery="";query=""}){Text("Clear",color=Accent)}
     }
     if(selectedTab=="Saved"&&visiblePins.isEmpty())Box(Modifier.fillMaxSize(),contentAlignment=Alignment.Center){Text("No saved pins yet. Tap the bookmark icon on a pin.",color=Muted)}
     else if(selectedTab=="Home"&&activeQuery.isNotBlank()&&visiblePins.isEmpty())Box(Modifier.fillMaxSize(),contentAlignment=Alignment.Center){Text("No demo pins match this search yet. Live image search is the next integration step.",color=Muted)}
     else LazyVerticalStaggeredGrid(columns=StaggeredGridCells.Fixed(2),modifier=Modifier.fillMaxSize(),contentPadding=PaddingValues(start=10.dp,end=10.dp,top=6.dp,bottom=14.dp),horizontalArrangement=Arrangement.spacedBy(10.dp),verticalItemSpacing=12.dp){
      staggeredItems(visiblePins,key={it.id}){pin->PinCard(pin,pin.id in savedIds,{toggleSaved(pin)},{selectedPin=pin})}
     }
    }
   }
  }
  selectedPin?.let{pin->
   AlertDialog(onDismissRequest={selectedPin=null},containerColor=SurfaceDark,title={Text(pin.title,color=Color.White)},text={
    Column{AsyncImage(pin.image,contentDescription=pin.title,modifier=Modifier.fillMaxWidth().height(250.dp).clip(RoundedCornerShape(14.dp)),contentScale=ContentScale.Crop);Spacer(Modifier.height(8.dp));Text("Saved from "+pin.creator,color=Muted)}
   },confirmButton={TextButton(onClick={toggleSaved(pin)}){Text(if(pin.id in savedIds)"Remove saved" else "Save pin",color=Accent)}},dismissButton={TextButton(onClick={selectedPin=null}){Text("Close",color=Color.White)}})
  }
 }
}

@Composable
private fun PinCard(pin:Pin,saved:Boolean,onSave:()->Unit,onOpen:()->Unit){
 Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(17.dp)).background(SurfaceDark).clickable(onClick=onOpen)){
  Box{
   AsyncImage(model=pin.image,contentDescription=pin.title,modifier=Modifier.fillMaxWidth().height(pin.height.dp),contentScale=ContentScale.Crop)
   IconButton(onClick=onSave,modifier=Modifier.align(Alignment.TopEnd).padding(6.dp).size(34.dp).background(Color(0x99000000),RoundedCornerShape(50))){
    Icon(if(saved)Icons.Default.Bookmark else Icons.Default.BookmarkBorder,contentDescription="Save",tint=Color.White,modifier=Modifier.size(19.dp))
   }
  }
  Column(Modifier.padding(horizontal=10.dp,vertical=9.dp)){Text(pin.title,color=Color.White,fontSize=13.sp,fontWeight=FontWeight.SemiBold,lineHeight=17.sp,maxLines=2);Spacer(Modifier.height(4.dp));Text(pin.creator,color=Muted,fontSize=11.sp)}
 }
}

@Composable
private fun ExploreScreen(onTopic:(String)->Unit){
 val topics=listOf("Anime art","Aesthetic","Photography","Gaming","Interior design","Digital art","Nature","Fashion","Cosplay","Typography")
 Column(Modifier.fillMaxSize().padding(16.dp)){
  Text("Explore topics",color=Color.White,fontSize=22.sp,fontWeight=FontWeight.Bold)
  Text("Choose a topic to refresh your Home feed.",color=Muted,modifier=Modifier.padding(top=5.dp,bottom=18.dp))
  topics.chunked(2).forEach{pair->
   Row(horizontalArrangement=Arrangement.spacedBy(10.dp),modifier=Modifier.fillMaxWidth().padding(bottom=10.dp)){
    pair.forEach{topic->Surface(color=SurfaceDark,shape=RoundedCornerShape(14.dp),modifier=Modifier.weight(1f).height(76.dp).clickable{onTopic(topic)}){Box(Modifier.padding(14.dp),contentAlignment=Alignment.CenterStart){Text(topic,color=Color.White,fontWeight=FontWeight.SemiBold)}}}
    if(pair.size==1)Spacer(Modifier.weight(1f))
   }
  }
 }
}

@Composable
private fun ProfileScreen(savedCount:Int,searches:Int,onClearHistory:()->Unit){
 Column(Modifier.fillMaxSize().padding(24.dp),horizontalAlignment=Alignment.CenterHorizontally){
  Spacer(Modifier.height(32.dp));Icon(Icons.Default.AccountCircle,contentDescription=null,tint=Muted,modifier=Modifier.size(82.dp));Spacer(Modifier.height(12.dp))
  Text("Your PINX profile",color=Color.White,fontSize=22.sp,fontWeight=FontWeight.Bold)
  Text("Your inspiration, all in one place.",color=Muted,modifier=Modifier.padding(top=6.dp))
  Spacer(Modifier.height(28.dp))
  Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(12.dp)){ProfileStat("Saved pins",savedCount.toString(),Modifier.weight(1f));ProfileStat("Searches",searches.toString(),Modifier.weight(1f))}
  Spacer(Modifier.height(14.dp))
  if(searches>0)TextButton(onClick=onClearHistory){Text("Clear search history",color=Accent)}
  Spacer(Modifier.height(12.dp));Text("PINX • Early build 0.2.0",color=Muted,fontSize=12.sp)
 }
}
@Composable
private fun ProfileStat(label:String,value:String,modifier:Modifier=Modifier){
 Surface(color=SurfaceDark,shape=RoundedCornerShape(16.dp),modifier=modifier){
  Column(Modifier.padding(18.dp),horizontalAlignment=Alignment.CenterHorizontally){Text(value,color=Color.White,fontSize=24.sp,fontWeight=FontWeight.Bold);Text(label,color=Muted,fontSize=12.sp)}
 }
}
