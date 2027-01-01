"use strict";

let lessonFile;

async function loadTestFile() {
    const response = await fetch('./testFile.json');
    lessonFile = await response.json();
    return lessonFile;
}

//document
const contentContainer = document.getElementById("content");

class page {
    title = "Untitled page";
    content = "Empty content";
    type = "Page";
    interactionRequired = false;


    get pageTitle(){
        return this.title;
    }
    get pageContent(){
        return this.content;
    }
    get pageType(){
        return this.type;
    }
    get pageSpecs(){
        return this.interactionRequired;
    }
    get rewards(){
        return this.exp;
    }

    display(contentDOM){
        contentDOM.querySelector("h1").innerHTML = this.title;
        contentDOM.querySelector("p").innerHTML = this.content;
    }

    constructor(object) {
        this.title = object.title;
        this.content = object.content;
        this.type = object.type;
        this.interactionRequired = object.interactionRequired;

        return this;
    }
}

/*
Precondition: .json file input
Postcondition: return an object
Error handling: return false
*/

class lesson {
    title = "Untitled";
    pageCount = 0;
    pages = [];
    exp = 0;
    currentPage = 0;

    constructor(jsonString) {
        let object;
        
        if (typeof(jsonString) === "string"){ //requires parsing into object
            try {
                object = JSON.parse(jsonString);
            } catch (error) {
                return false;
            }
        } else{
            object = jsonString;
        }
                
        this.title = object.title;
        this.description = object.description;
        this.pageCount = object.pages.length;
        this.exp = object.experience;

        for(let i = 0; i < object.pages.length; i++){
            if(object.pages[i]){
                this.pages.push(new page(object.pages[i]));
            }
        }
    }

    advancePage(){
        if(this.currentPage +1 < this.pageCount){
            this.currentPage++;
            this.pages[this.currentPage].display(contentContainer);
            document.getElementById("pageCount").textContent = `${this.currentPage+1}/${this.pageCount}`
        }
    }

    backPage(){
        if(this.currentPage > 0){
            this.currentPage--;
            this.pages[this.currentPage].display(contentContainer);
            document.getElementById("pageCount").textContent = `${this.currentPage+1}/${this.pageCount}`
        }
    }
}

let lessonObject;

async function initialize() {
    await loadTestFile();
    lessonObject = new lesson(lessonFile);

    lessonObject.pages[0].display(contentContainer);
    document.getElementById('lessonTitle').textContent = lessonObject.title;
    document.getElementById('lessonDescription').textContent = lessonObject.description;

    document.getElementById("pageCount").textContent = `${lessonObject.currentPage+1}/${lessonObject.pageCount}`;

    document.getElementById("forwardBtn").addEventListener('click', function(){
        lessonObject.advancePage();
    });
    document.getElementById("backwardBtn").addEventListener('click', function(){
        lessonObject.backPage();
    });
}

initialize();
